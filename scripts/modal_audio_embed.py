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

import os
import subprocess
import tempfile
from typing import Literal

import modal

MERT_MODEL_ID = "m-a-p/MERT-v1-95M"
CLAP_MODEL_ID = "laion/larger_clap_music_and_speech"
MAX_TEXTS_PER_REQUEST = 256
MAX_TEXT_LENGTH = 200

app = modal.App("hearitfresh-audio-embed")


def _prefetch_models():
    """Downloads MERT + CLAP + htdemucs weights into the image at build time for fast cold starts."""
    from demucs.pretrained import get_model as get_demucs_model
    from transformers import AutoModel, ClapModel, ClapProcessor, Wav2Vec2FeatureExtractor

    Wav2Vec2FeatureExtractor.from_pretrained(MERT_MODEL_ID, trust_remote_code=True)
    AutoModel.from_pretrained(MERT_MODEL_ID, trust_remote_code=True)
    ClapProcessor.from_pretrained(CLAP_MODEL_ID)
    ClapModel.from_pretrained(CLAP_MODEL_ID)
    get_demucs_model("htdemucs")


image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install(
        "fastapi>=0.115.0",
        "httpx>=0.27.0",
        "numpy>=1.26.0",
        "pydantic>=2.7.0",
        "torch>=2.3.0",
        "torchaudio>=2.3.0",
        "demucs>=4.0.0",
        "transformers>=4.44.0",
        "nnAudio>=0.3.3",
    )
    .run_function(_prefetch_models)
)


def _decode_audio_pcm_stereo(audio_bytes: bytes, sample_rate: int):
    """Decodes MP3/M4A preview bytes into stereo [2, T] float32 PCM via ffmpeg."""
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
                "2",
                "-ar",
                str(sample_rate),
                "pipe:1",
            ],
            capture_output=True,
            check=True,
        )
        return np.frombuffer(proc.stdout, dtype=np.float32).reshape(-1, 2).T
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


# gpu_lock runs one song at a time per container, so a low max_inputs is what makes Modal add containers
# a container needs ~20s to load the models, longer than an audio burst, so extras wait warm while the app is in use
@app.cls(
    image=image,
    gpu="T4",
    scaledown_window=30,
    max_containers=6,
    buffer_containers=3,
    timeout=120,
    secrets=[modal.Secret.from_name("hearitfresh-audio")],
)
@modal.concurrent(max_inputs=2)
class AudioEmbedder:
    @modal.enter()
    def load_models(self):
        import threading
        import torch
        from demucs.pretrained import get_model as get_demucs_model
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

        self.demucs_model = get_demucs_model("htdemucs").to(self.device)
        self.demucs_model.eval()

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

    def _extract_vocal_intensity(self, wav_48k_stereo, fallback_mono_24k) -> dict[str, float]:
        """Isolates the vocal stem with htdemucs on GPU and measures vocal loudness/harshness/flux."""
        import torch
        import torchaudio
        from demucs.apply import apply_model

        try:
            # First 20s is plenty for vocal delivery and keeps GPU inference under ~0.7s
            stereo_20s = torch.from_numpy(wav_48k_stereo[:, : 48000 * 20].copy()).to(self.device)
            stereo_44k = torchaudio.functional.resample(stereo_20s, 48000, 44100).unsqueeze(0)
            with torch.no_grad():
                sources = apply_model(
                    self.demucs_model, stereo_44k, shifts=0, split=True, progress=False
                )[0]
            # htdemucs source order: ['drums', 'bass', 'other', 'vocals']
            vocals_mono_44k = sources[3].mean(dim=0)
            vocals_24k = (
                torchaudio.functional.resample(vocals_mono_44k, 44100, 24000)
                .cpu()
                .numpy()
            )
            metrics = self._intensity_metrics(vocals_24k, 24000)
            # Fall back to full-mix intensity if vocals are effectively silent (instrumental)
            if metrics["p90_db"] < -45.0:
                return self._intensity_metrics(fallback_mono_24k, 24000)
            return metrics
        except Exception:
            return self._intensity_metrics(fallback_mono_24k, 24000)

    def _embed_mert(self, waveform_24k) -> list[float]:
        import torch

        sr = self.mert_processor.sampling_rate  # 24000 Hz
        inputs = self.mert_processor(waveform_24k, sampling_rate=sr, return_tensors="pt")
        inputs = {k: v.to(self.device) for k, v in inputs.items()}

        with torch.no_grad():
            outputs = self.mert_model(**inputs, output_hidden_states=True)
            if outputs.hidden_states is not None:
                selected = torch.stack(outputs.hidden_states[6:], dim=0)
                pooled = selected.mean(dim=(0, 2)).squeeze(0).cpu().numpy()
            else:
                pooled = outputs.last_hidden_state.mean(dim=1).squeeze(0).cpu().numpy()

        return _l2_normalize(pooled)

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

    def _embed_clap_text(self, texts: list[str]) -> list[list[float]]:
        import torch

        inputs = self.clap_processor(text=texts, return_tensors="pt", padding=True)
        inputs = {k: v.to(self.device) for k, v in inputs.items()}

        with self.gpu_lock, torch.no_grad():
            out = self.clap_model.get_text_features(**inputs)
            if not isinstance(out, torch.Tensor):
                out = out.pooler_output
            embeds = out.cpu().numpy()

        return [_l2_normalize(row) for row in embeds]

    def _embed_sync(self, audio_bytes: bytes, models: list[str]) -> dict:
        import numpy as np
        from scipy.signal import resample_poly

        # Decode once at 48 kHz stereo; derive mono 48 kHz (CLAP), mono 24 kHz (MERT), and stereo 44.1 kHz (htdemucs)
        wav_48k_stereo = _decode_audio_pcm_stereo(audio_bytes, 48000)[:, : 48000 * 30]
        wav_48k_mono = wav_48k_stereo.mean(axis=0).astype(np.float32)
        wav_24k_mono = (
            resample_poly(wav_48k_mono, 1, 2).astype(np.float32)
            if "mert" in models
            else None
        )

        mert_vec = None
        intensity = None
        clap_vec = None

        with self.gpu_lock:
            if "mert" in models and wav_24k_mono is not None:
                mert_vec = self._embed_mert(wav_24k_mono)
                intensity = self._extract_vocal_intensity(wav_48k_stereo, wav_24k_mono)
            if "clap" in models:
                clap_vec = self._embed_clap(wav_48k_mono)

        return {"mert": mert_vec, "clap": clap_vec, "intensity": intensity}

    @modal.asgi_app()
    def web(self):
        import asyncio
        import httpx
        from fastapi import FastAPI, Header, HTTPException
        from pydantic import BaseModel, Field

        web_app = FastAPI(title="HearItFresh Modal Audio Embedder")
        expected_token = os.getenv("AUDIO_EMBEDDING_TOKEN", "").strip()

        class EmbedRequest(BaseModel):
            url: str
            models: list[Literal["mert", "clap"]] = ["mert", "clap"]

        class EmbedTextRequest(BaseModel):
            texts: list[str] = Field(min_length=1, max_length=MAX_TEXTS_PER_REQUEST)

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

        @web_app.post("/embed-text")
        async def embed_text(
            req: EmbedTextRequest, authorization: str | None = Header(default=None)
        ):
            if expected_token and authorization != f"Bearer {expected_token}":
                raise HTTPException(status_code=401, detail="Unauthorized")

            texts = [t.strip() for t in req.texts]
            if any(not t or len(t) > MAX_TEXT_LENGTH for t in texts):
                raise HTTPException(
                    status_code=422,
                    detail=f"Each text must be 1-{MAX_TEXT_LENGTH} characters",
                )

            return {"clap": await asyncio.to_thread(self._embed_clap_text, texts)}

        return web_app
