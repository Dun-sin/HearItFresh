"""
Local (or self-hosted GPU) audio embedding server for HearItFresh.

Runs both:
  - MERT-v1-95M (768-dim): pure musicality (harmony, rhythm, vocal phrasing & intensity)
  - LAION-CLAP larger_clap_music_and_speech (512-dim): timbre, genre, instrumentation & vibe

Usage:
  pip install -r scripts/requirements-audio.txt
  uvicorn scripts.audio-embed-server:app --host 127.0.0.1 --port 8100
  # or: python scripts/audio-embed-server.py
"""

from __future__ import annotations

import os
import subprocess
import tempfile
from typing import Literal

import httpx
import numpy as np
import torch
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
from transformers import AutoModel, ClapModel, ClapProcessor, Wav2Vec2FeatureExtractor

MERT_MODEL_ID = os.getenv("MERT_MODEL_ID", "m-a-p/MERT-v1-95M")
CLAP_MODEL_ID = os.getenv("CLAP_MODEL_ID", "laion/larger_clap_music_and_speech")
AUTH_TOKEN = os.getenv("AUDIO_EMBEDDING_TOKEN", "").strip()
MAX_TEXTS_PER_REQUEST = 256
MAX_TEXT_LENGTH = 200
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"

app = FastAPI(title="HearItFresh Audio Embedding Service")

_mert_model = None
_mert_processor = None
_clap_model = None
_clap_processor = None


class EmbedRequest(BaseModel):
    url: str
    models: list[Literal["mert", "clap"]] = ["mert", "clap"]


class EmbedTextRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=MAX_TEXTS_PER_REQUEST)


def _get_mert():
    global _mert_model, _mert_processor
    if _mert_model is None:
        _mert_processor = Wav2Vec2FeatureExtractor.from_pretrained(
            MERT_MODEL_ID, trust_remote_code=True
        )
        _mert_model = AutoModel.from_pretrained(
            MERT_MODEL_ID, trust_remote_code=True
        ).to(DEVICE)
        _mert_model.config.output_hidden_states = True
        _mert_model.eval()
    return _mert_processor, _mert_model


def _get_clap():
    global _clap_model, _clap_processor
    if _clap_model is None:
        _clap_processor = ClapProcessor.from_pretrained(CLAP_MODEL_ID)
        _clap_model = ClapModel.from_pretrained(CLAP_MODEL_ID).to(DEVICE)
        _clap_model.eval()
    return _clap_processor, _clap_model


def _decode_audio_pcm(audio_bytes: bytes, sample_rate: int) -> np.ndarray:
    """Decodes MP3/M4A preview bytes into mono float32 PCM via ffmpeg."""
    with tempfile.NamedTemporaryFile(suffix=".audio", delete=False) as tmp:
        tmp.write(audio_bytes)
        tmp_path = tmp.name

    try:
        proc = subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-i",
                tmp_path,
                "-f",
                "f32le",
                "-ac",
                "1",
                "-ar",
                str(sample_rate),
                "pipe:1",
            ],
            capture_output=True,
            check=True,
        )
        return np.frombuffer(proc.stdout, dtype=np.float32)
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass


def _l2_normalize(vec: np.ndarray) -> list[float]:
    norm = float(np.linalg.norm(vec))
    if norm > 0 and np.isfinite(norm):
        vec = vec / norm
    return vec.astype(float).tolist()


def _intensity_metrics(wav_mono: np.ndarray, sr: int) -> dict[str, float]:
    """Measures peak-section loudness (p90 dB), high-freq harshness (>2.5 kHz), and spectral flux."""
    n_fft = 1024
    hop = 512
    if len(wav_mono) < n_fft + hop:
        return {"p90_db": -30.0, "harshness": 0.0, "flux": 0.0}

    frames = np.lib.stride_tricks.sliding_window_view(wav_mono, n_fft)[::hop]
    frame_rms = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)
    p90_db = float(20.0 * np.log10(np.percentile(frame_rms, 90) + 1e-9))

    window = np.hanning(n_fft).astype(np.float32)
    spec = np.abs(np.fft.rfft(frames * window, axis=1))
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
    total_e = np.sum(spec ** 2, axis=1) + 1e-12
    hi_mask = freqs >= 2500.0
    harshness = float(np.mean(np.sum(spec[:, hi_mask] ** 2, axis=1) / total_e))

    spec_norm = spec / (np.linalg.norm(spec, axis=1, keepdims=True) + 1e-9)
    flux = float(np.mean(np.linalg.norm(np.diff(spec_norm, axis=0), axis=1)))
    return {"p90_db": p90_db, "harshness": harshness, "flux": flux}


def _embed_mert(audio_bytes: bytes) -> tuple[list[float], dict[str, float]]:
    processor, model = _get_mert()
    sr = processor.sampling_rate  # 24000 Hz
    waveform = _decode_audio_pcm(audio_bytes, sr)
    # Cap at 30 seconds to keep CPU/GPU memory bounded
    waveform = waveform[: sr * 30]
    intensity = _intensity_metrics(waveform, sr)

    inputs = processor(waveform, sampling_rate=sr, return_tensors="pt")
    inputs = {k: v.to(DEVICE) for k, v in inputs.items()}

    with torch.no_grad():
        outputs = model(**inputs, output_hidden_states=True)
        # Layers 6-12 balance acoustic timbre/vocal intensity with musical semantics
        if outputs.hidden_states is not None:
            selected = torch.stack(outputs.hidden_states[6:], dim=0)  # [layers, B, T, D]
            pooled = selected.mean(dim=(0, 2)).squeeze(0).cpu().numpy()
        else:
            pooled = outputs.last_hidden_state.mean(dim=1).squeeze(0).cpu().numpy()

    return _l2_normalize(pooled), intensity


def _embed_clap(audio_bytes: bytes) -> list[float]:
    processor, model = _get_clap()
    sr = 48000
    waveform = _decode_audio_pcm(audio_bytes, sr)
    waveform = waveform[: sr * 30]

    inputs = processor(audio=waveform, sampling_rate=sr, return_tensors="pt")
    inputs = {k: v.to(DEVICE) for k, v in inputs.items()}

    with torch.no_grad():
        out = model.get_audio_features(**inputs)
        if not isinstance(out, torch.Tensor):
            out = out.pooler_output
        embeds = out.squeeze(0).cpu().numpy()

    return _l2_normalize(embeds)


def _embed_clap_text(texts: list[str]) -> list[list[float]]:
    processor, model = _get_clap()
    inputs = processor(text=texts, return_tensors="pt", padding=True)
    inputs = {k: v.to(DEVICE) for k, v in inputs.items()}

    with torch.no_grad():
        out = model.get_text_features(**inputs)
        if not isinstance(out, torch.Tensor):
            out = out.pooler_output
        embeds = out.cpu().numpy()

    return [_l2_normalize(row) for row in embeds]


@app.get("/health")
def health():
    return {"status": "ok", "device": DEVICE, "mert": MERT_MODEL_ID, "clap": CLAP_MODEL_ID}


@app.post("/embed")
async def embed(req: EmbedRequest, authorization: str | None = Header(default=None)):
    if AUTH_TOKEN and authorization != f"Bearer {AUTH_TOKEN}":
        raise HTTPException(status_code=401, detail="Unauthorized")

    try:
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            resp = await client.get(req.url)
            resp.raise_for_status()
            audio_bytes = resp.content
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to download preview: {exc}")

    result: dict = {"mert": None, "clap": None, "intensity": None}
    if "mert" in req.models:
        mert_vec, intensity = _embed_mert(audio_bytes)
        result["mert"] = mert_vec
        result["intensity"] = intensity
    if "clap" in req.models:
        result["clap"] = _embed_clap(audio_bytes)

    return result


@app.post("/embed-text")
def embed_text(req: EmbedTextRequest, authorization: str | None = Header(default=None)):
    if AUTH_TOKEN and authorization != f"Bearer {AUTH_TOKEN}":
        raise HTTPException(status_code=401, detail="Unauthorized")

    texts = [t.strip() for t in req.texts]
    if any(not t or len(t) > MAX_TEXT_LENGTH for t in texts):
        raise HTTPException(
            status_code=422, detail=f"Each text must be 1-{MAX_TEXT_LENGTH} characters"
        )

    return {"clap": _embed_clap_text(texts)}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("PORT", "8100")))
