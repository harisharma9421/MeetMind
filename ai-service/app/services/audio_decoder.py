"""Centralized media decoder using SciPy (WAV) and PyAV (compressed audio & video).

No system FFmpeg / FFprobe executable or subprocess is invoked. PyAV links to
bundled native FFmpeg shared libraries inside its prebuilt Python wheel.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly

from app.config import settings
from app.errors import ServiceError

SUPPORTED_MEDIA_EXTENSIONS = {".wav", ".mp3", ".mp4", ".m4a", ".webm", ".ogg", ".flac", ".aac"}
TARGET_SAMPLE_RATE = 16000


@dataclass
class DecodedMedia:
    samples: np.ndarray
    sample_rate: int
    duration_seconds: float
    channels: int
    original_sample_rate: int
    codec: str
    format_name: str
    decoder: str


def decoder_capabilities() -> dict:
    """Inspect runtime availability of PyAV, NumPy, and SciPy without hardcoding."""
    av_ok = False
    av_version = None
    try:
        import av  # noqa: F401
        av_ok = True
        av_version = getattr(av, "__version__", "installed")
    except Exception:
        av_ok = False

    scipy_ok = wavfile is not None and resample_poly is not None
    numpy_ok = np is not None

    return {
        "ready": bool(av_ok and numpy_ok and scipy_ok),
        "pyav": av_ok,
        "pyavVersion": av_version,
        "numpy": numpy_ok,
        "numpyVersion": getattr(np, "__version__", None),
        "scipy": scipy_ok,
        "supportedFormats": sorted(ext.lstrip(".") for ext in SUPPORTED_MEDIA_EXTENSIONS),
        "systemFfmpegRequired": False,
    }


def _normalize_pcm(data: np.ndarray) -> np.ndarray:
    if data.dtype == np.float32:
        out = data
    elif data.dtype == np.float64:
        out = data.astype(np.float32)
    elif np.issubdtype(data.dtype, np.integer):
        info = np.iinfo(data.dtype)
        scale = float(max(abs(info.min), info.max))
        out = data.astype(np.float32) / (scale if scale > 0 else 1.0)
    else:
        out = data.astype(np.float32)

    if out.ndim == 2:
        out = out.mean(axis=1, dtype=np.float32)
    elif out.ndim > 2:
        out = out.reshape(out.shape[0], -1).mean(axis=1, dtype=np.float32)

    return np.clip(np.ascontiguousarray(out, dtype=np.float32), -1.0, 1.0)


def _resample_array(samples: np.ndarray, orig_rate: int, target_rate: int) -> np.ndarray:
    if orig_rate == target_rate or samples.size == 0:
        return samples.astype(np.float32, copy=False)
    gcd = math.gcd(int(orig_rate), int(target_rate))
    up = int(target_rate) // gcd
    down = int(orig_rate) // gcd
    resampled = resample_poly(samples, up, down)
    return np.clip(np.ascontiguousarray(resampled, dtype=np.float32), -1.0, 1.0)


def _decode_wav_scipy(path: Path, target_sample_rate: int) -> DecodedMedia:
    orig_rate, data = wavfile.read(str(path))
    if data.size == 0:
        raise ServiceError("The uploaded WAV recording contains no audio samples.", 422)
    channels = int(data.shape[1]) if data.ndim == 2 else 1
    duration_s = float(data.shape[0]) / float(orig_rate)
    _check_duration(duration_s)

    mono = _normalize_pcm(data)
    resampled = _resample_array(mono, int(orig_rate), target_sample_rate)
    actual_duration = float(resampled.shape[0]) / float(target_sample_rate)
    return DecodedMedia(
        samples=resampled,
        sample_rate=target_sample_rate,
        duration_seconds=actual_duration,
        channels=channels,
        original_sample_rate=int(orig_rate),
        codec="pcm",
        format_name="wav",
        decoder="scipy",
    )


def _check_duration(duration_seconds: float) -> None:
    if duration_seconds > settings.max_audio_duration_seconds:
        raise ServiceError(
            f"Recording exceeds maximum allowed duration of {settings.max_audio_duration_seconds} seconds.",
            400,
        )


def _decode_with_pyav(path: Path, target_sample_rate: int) -> DecodedMedia:
    try:
        import av
    except ImportError as exc:
        raise ServiceError(
            "PyAV (av) is not installed in the AI service environment. Run: pip install -r requirements.txt",
            503,
        ) from exc

    container = None
    try:
        container = av.open(str(path))
    except Exception as exc:
        raise ServiceError(f"Could not open media file: {exc}", 422) from exc

    try:
        audio_streams = [s for s in container.streams if s.type == "audio"]
        if not audio_streams:
            raise ServiceError("This media file does not contain an audio stream.", 422)

        stream = audio_streams[0]
        # Decode only the selected audio stream; skip video/subtitle packets completely.
        codec_name = getattr(stream.codec_context, "name", "unknown") or "unknown"
        orig_rate = int(stream.codec_context.sample_rate or target_sample_rate)
        channels = int(stream.codec_context.channels or 1)
        format_name = str(getattr(container.format, "name", "") or path.suffix.lstrip(".")).split(",")[0]

        if stream.duration and stream.time_base:
            est_dur = float(stream.duration * stream.time_base)
            _check_duration(est_dur)

        resampler = av.AudioResampler(
            format="flt",
            layout="mono",
            rate=target_sample_rate,
        )

        chunks: list[np.ndarray] = []
        total_samples = 0
        max_samples = settings.max_audio_duration_seconds * target_sample_rate

        for frame in container.decode(stream):
            resampled_frames = resampler.resample(frame)
            if not isinstance(resampled_frames, list):
                resampled_frames = [resampled_frames] if resampled_frames is not None else []
            for rf in resampled_frames:
                arr = rf.to_ndarray()
                flat = np.asarray(arr, dtype=np.float32).reshape(-1)
                if flat.size:
                    total_samples += flat.size
                    if total_samples > max_samples:
                        raise ServiceError(
                            f"Recording exceeds maximum allowed duration of {settings.max_audio_duration_seconds} seconds.",
                            400,
                        )
                    chunks.append(flat)

        # Flush resampler buffers at EOF.
        flushed = resampler.resample(None)
        if not isinstance(flushed, list):
            flushed = [flushed] if flushed is not None else []
        for rf in flushed:
            arr = rf.to_ndarray()
            flat = np.asarray(arr, dtype=np.float32).reshape(-1)
            if flat.size:
                total_samples += flat.size
                chunks.append(flat)

        if not chunks or total_samples == 0:
            raise ServiceError("No decodable audio samples were found in this file.", 422)

        samples = np.clip(np.concatenate(chunks).astype(np.float32, copy=False), -1.0, 1.0)
        duration_seconds = float(samples.shape[0]) / float(target_sample_rate)

        return DecodedMedia(
            samples=samples,
            sample_rate=target_sample_rate,
            duration_seconds=duration_seconds,
            channels=channels,
            original_sample_rate=orig_rate,
            codec=codec_name,
            format_name=format_name,
            decoder="pyav",
        )
    except ServiceError:
        raise
    except Exception as exc:
        raise ServiceError(f"Could not decode audio stream: {exc}", 422) from exc
    finally:
        if container is not None:
            container.close()


def decode_audio_with_metadata(file_path: str, target_sample_rate: int = TARGET_SAMPLE_RATE) -> DecodedMedia:
    """Validate and decode an audio or video file into a 16 kHz mono float32 waveform."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise ServiceError("Media file does not exist.", 404)

    size_bytes = path.stat().st_size
    if size_bytes <= 0:
        raise ServiceError("The uploaded recording is empty.", 400)
    effective_limit_mb = max(settings.max_upload_mb, settings.max_raw_upload_mb)
    max_bytes = effective_limit_mb * 1024 * 1024
    if size_bytes > max_bytes:
        raise ServiceError(f"File exceeds the {effective_limit_mb} MB limit.", 400)

    ext = path.suffix.lower()
    if ext not in SUPPORTED_MEDIA_EXTENSIONS:
        raise ServiceError(
            f"Unsupported media format '{ext or 'unknown'}'. Supported: {', '.join(sorted(SUPPORTED_MEDIA_EXTENSIONS))}.",
            400,
        )

    if ext == ".wav":
        try:
            return _decode_wav_scipy(path, target_sample_rate)
        except ServiceError:
            raise
        except Exception:
            # Fall back to PyAV for compressed/non-standard WAV codecs (e.g., ADPCM, mu-law).
            return _decode_with_pyav(path, target_sample_rate)

    return _decode_with_pyav(path, target_sample_rate)


def decode_audio(file_path: str, target_sample_rate: int = TARGET_SAMPLE_RATE) -> tuple[np.ndarray, int]:
    """Decode any supported audio/video file to (float32 mono samples, sample_rate)."""
    decoded = decode_audio_with_metadata(file_path, target_sample_rate=target_sample_rate)
    return decoded.samples, decoded.sample_rate
