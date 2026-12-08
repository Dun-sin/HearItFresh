"""
One-command serverless GPU deployment for HearItFresh audio embeddings on Modal.

Runs both:
  - MERT-v1-95M (768-dim): pure musicality (harmony, rhythm, vocal phrasing & intensity)
  - LAION-CLAP larger_clap_music_and_speech (512-dim): timbre, genre, instrumentation & vibe

Free tier math:
  Modal Starter gives $30/mo free credit (~50 hrs of T4 GPU at $0.000164/sec).
  Scales to $0 when idle after 60s.

Deploy steps:
  1. pip install modal
  2. modal setup
  3. (Optional auth) modal secret create hearitfresh-audio AUDIO_EMBEDDING_TOKEN=<random-secret>
  4. modal deploy scripts/modal_audio_embed.py
  5. Copy the printed HTTPS URL into Vercel's AUDIO_EMBEDDING_URL env var
     (and AUDIO_EMBEDDING_TOKEN if you created the secret).
"""

from __future__ import annotations

import os
import subprocess
import tempfile
from typing import Literal

import modal

MERT_MODEL_ID = "m-a-p/MERT-v1-95M"
CLAP_MODEL_ID = "laion/larger_clap_music_and_speech"

app = modal.App("hearitfresh-audio-embed")


def _prefetch_models():
    """Downloads MERT + CLAP weights into the image at build time for fast cold starts."""
    from transformers import AutoModel, ClapModel, ClapProcessor, Wav2Vec2FeatureExtractor

    Wav2Vec2FeatureExtractor.from_pretrained(MERT_MODEL_ID, trust_remote_code=True)
    AutoModel.from_pretrained(MERT_MODEL_ID, trust_remote_code=True)
    ClapProcessor.from_pretrained(CLAP_MODEL_ID)
    ClapModel.from_pretrained(CLAP_MODEL_ID)


image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install(
        "fastapi>=0.115.0",
        "httpx>=0.27.0",
        "numpy>=1.26.0",
        "pydantic>=2.7.0",
        "torch>=2.3.0",
        "transformers>=4.44.0",
        "nnAudio>=0.3.3",
    )
    .run_function(_prefetch_models)
)


def _decode_audio_pcm(audio_bytes: bytes, sample_rate: int):
    import numpy as np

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


def _l2_normalize(vec) -> list[float]:
    import numpy as np

    norm = float(np.linalg.norm(vec))
    if norm > 0 and np.isfinite(norm):
        vec = vec / norm
    return vec.astype(float).tolist()


@app.cls(
    image=image,
    gpu="T4",
    scaledown_window=60,
    timeout=120,
    secrets=[modal.Secret.from_name("hearitfresh-audio")],
)
@modal.concurrent(max_inputs=8)
class AudioEmbedder:
    @modal.enter()
    def load_models(self):
        import threading
        import torch
        from transformers import AutoModel, ClapModel, ClapProcessor, Wav2Vec2FeatureExtractor

        self.gpu_lock = threading.Lock()
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self.mert_processor = Wav2Vec2FeatureExtractor.from_pretrained(
            MERT_MODEL_ID, trust_remote_code=True
        )
        self.mert_model = AutoModel.from_pretrained(
            MERT_MODEL_ID, trust_remote_code=True
        ).to(self.device)
        self.mert_model.config.output_hidden_states = True
        self.mert_model.eval()

        self.clap_processor = ClapProcessor.from_pretrained(CLAP_MODEL_ID)
        self.clap_model = ClapModel.from_pretrained(CLAP_MODEL_ID).to(self.device)
        self.clap_model.eval()

    def _intensity_metrics(self, wav_mono, sr: int) -> dict[str, float]:
        import numpy as np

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

    def _embed_mert(self, waveform_24k) -> tuple[list[float], dict[str, float]]:
        import torch

        sr = self.mert_processor.sampling_rate  # 24000 Hz
        intensity = self._intensity_metrics(waveform_24k, sr)
        inputs = self.mert_processor(waveform_24k, sampling_rate=sr, return_tensors="pt")
        inputs = {k: v.to(self.device) for k, v in inputs.items()}

        with torch.no_grad():
            outputs = self.mert_model(**inputs, output_hidden_states=True)
            if outputs.hidden_states is not None:
                selected = torch.stack(outputs.hidden_states[6:], dim=0)
                pooled = selected.mean(dim=(0, 2)).squeeze(0).cpu().numpy()
            else:
                pooled = outputs.last_hidden_state.mean(dim=1).squeeze(0).cpu().numpy()

        return _l2_normalize(pooled), intensity

    def _embed_clap(self, waveform_48k) -> list[float]:
        import torch

        inputs = self.clap_processor(audio=waveform_48k, sampling_rate=48000, return_tensors="pt")
        inputs = {k: v.to(self.device) for k, v in inputs.items()}

        with torch.no_grad():
            out = self.clap_model.get_audio_features(**inputs)
            if not isinstance(out, torch.Tensor):
                out = out.pooler_output
            embeds = out.squeeze(0).cpu().numpy()

        return _l2_normalize(embeds)

    def _embed_sync(self, audio_bytes: bytes, models: list[str]) -> dict:
        import numpy as np
        from scipy.signal import resample_poly

        # Decode once at 48 kHz and downsample 2:1 in-memory for MERT (24 kHz)
        wav_48k = _decode_audio_pcm(audio_bytes, 48000)[: 48000 * 30]
        wav_24k = (
            resample_poly(wav_48k, 1, 2).astype(np.float32)
            if "mert" in models
            else None
        )

        mert_vec = None
        intensity = None
        clap_vec = None

        with self.gpu_lock:
            if "mert" in models and wav_24k is not None:
                mert_vec, intensity = self._embed_mert(wav_24k)
            if "clap" in models:
                clap_vec = self._embed_clap(wav_48k)

        return {"mert": mert_vec, "clap": clap_vec, "intensity": intensity}

    @modal.asgi_app()
    def web(self):
        import asyncio
        import httpx
        from fastapi import FastAPI, Header, HTTPException
        from pydantic import BaseModel

        web_app = FastAPI(title="HearItFresh Modal Audio Embedder")
        expected_token = os.getenv("AUDIO_EMBEDDING_TOKEN", "").strip()

        class EmbedRequest(BaseModel):
            url: str
            models: list[Literal["mert", "clap"]] = ["mert", "clap"]

        @web_app.get("/health")
        def health():
            return {
                "status": "ok",
                "device": self.device,
                "mert": MERT_MODEL_ID,
                "clap": CLAP_MODEL_ID,
            }

        @web_app.post("/embed")
        async def embed(
            req: EmbedRequest, authorization: str | None = Header(default=None)
        ):
            if expected_token and authorization != f"Bearer {expected_token}":
                raise HTTPException(status_code=401, detail="Unauthorized")

            try:
                async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
                    resp = await client.get(req.url)
                    resp.raise_for_status()
                    audio_bytes = resp.content
            except Exception as exc:
                raise HTTPException(
                    status_code=400, detail=f"Failed to download preview: {exc}"
                )

            return await asyncio.to_thread(self._embed_sync, audio_bytes, req.models)

        return web_app
