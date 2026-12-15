"""Tests for centralized PyAV + SciPy audio decoder (no system FFmpeg executable)."""

from __future__ import annotations

from fractions import Fraction
from pathlib import Path

import av
import numpy as np
import pytest
from scipy.io import wavfile

from app.errors import ServiceError
from app.services.audio_decoder import decode_audio, decode_audio_with_metadata, decoder_capabilities


def _sine_wave(duration_s: float = 1.5, freq: float = 440.0, sample_rate: int = 24000, channels: int = 2) -> np.ndarray:
    t = np.linspace(0, duration_s, int(duration_s * sample_rate), endpoint=False, dtype=np.float32)
    mono = 0.4 * np.sin(2.0 * np.pi * freq * t)
    if channels == 1:
        return mono
    return np.column_stack([mono, 0.5 * mono]).astype(np.float32)


def _write_encoded_file(
    path: Path,
    container_fmt: str,
    codec_name: str,
    sample_rate: int = 24000,
    channels: int = 2,
    duration_s: float = 1.2,
    include_video: bool = False,
):
    samples = _sine_wave(duration_s=duration_s, sample_rate=sample_rate, channels=channels)
    with av.open(str(path), mode="w", format=container_fmt) as container:
        if include_video:
            vstream = container.add_stream("mpeg4", rate=10)
            vstream.cctx.width = 64
            vstream.cctx.height = 64
            vstream.cctx.pix_fmt = "yuv420p"
            vstream.cctx.time_base = Fraction(1, 10)
            for idx in range(int(duration_s * 10)):
                vframe = av.VideoFrame(64, 64, "yuv420p")
                vframe.pts = idx
                vframe.time_base = Fraction(1, 10)
                for pkt in vstream.encode(vframe):
                    if pkt.pts is not None:
                        container.mux(pkt)
            for pkt in vstream.encode():
                if pkt.pts is not None:
                    container.mux(pkt)

        if codec_name:
            astream = container.add_stream(codec_name, rate=sample_rate)
            layout = "stereo" if channels == 2 else "mono"
            astream.cctx.layout = layout
            astream.cctx.time_base = Fraction(1, sample_rate)
            pcm = (samples.T if channels == 2 else samples[None, :]).astype(np.float32)
            chunk_size = 1024
            pts_cursor = 0
            for offset in range(0, pcm.shape[1], chunk_size):
                seg = np.ascontiguousarray(pcm[:, offset:offset + chunk_size])
                frame = av.AudioFrame.from_ndarray(seg, format="fltp", layout=layout)
                frame.sample_rate = sample_rate
                frame.pts = pts_cursor
                frame.time_base = Fraction(1, sample_rate)
                pts_cursor += seg.shape[1]
                for pkt in astream.encode(frame):
                    if pkt.pts is None:
                        pkt.pts = pts_cursor
                        pkt.dts = pts_cursor
                    container.mux(pkt)
            for pkt in astream.encode(None):
                if pkt.pts is not None:
                    container.mux(pkt)


def test_no_system_ffmpeg_required():
    caps = decoder_capabilities()
    assert caps["ready"] is True
    assert caps["pyav"] is True
    assert caps["numpy"] is True
    assert caps["scipy"] is True
    assert caps["systemFfmpegRequired"] is False


def test_wav_decoding_stereo_resample_normalize(tmp_path: Path):
    wav_path = tmp_path / "stereo_24k.wav"
    stereo = _sine_wave(duration_s=1.0, sample_rate=24000, channels=2)
    int16_pcm = (stereo * 32767.0).astype(np.int16)
    wavfile.write(str(wav_path), 24000, int16_pcm)

    samples, sr = decode_audio(str(wav_path))
    assert sr == 16000
    assert samples.dtype == np.float32
    assert samples.ndim == 1
    assert abs(len(samples) - 16000) <= 64
    assert float(np.max(np.abs(samples))) <= 1.0


@pytest.mark.parametrize(
    "ext,fmt,codec,include_video",
    [
        (".mp3", "mp3", "mp3", False),
        (".mp4", "mp4", "aac", False),
        (".m4a", "ipod", "aac", False),
        (".webm", "webm", "libopus", False),
        (".ogg", "ogg", "libopus", False),
        (".flac", "flac", "flac", False),
    ],
)
def test_pyav_decoding_formats(tmp_path: Path, ext: str, fmt: str, codec: str, include_video: bool):
    media_path = tmp_path / f"sample{ext}"
    src_rate = 48000 if codec == "libopus" else 24000
    _write_encoded_file(media_path, fmt, codec, sample_rate=src_rate, channels=2, duration_s=1.0, include_video=include_video)

    meta = decode_audio_with_metadata(str(media_path))
    assert meta.sample_rate == 16000
    assert meta.samples.dtype == np.float32
    assert meta.samples.ndim == 1
    assert meta.duration_seconds > 0.7
    assert meta.decoder == "pyav"


def test_empty_and_corrupted_and_video_without_audio(tmp_path: Path):
    empty_file = tmp_path / "empty.wav"
    empty_file.write_bytes(b"")
    with pytest.raises(ServiceError) as exc_empty:
        decode_audio(str(empty_file))
    assert exc_empty.value.status_code == 400

    bad_file = tmp_path / "corrupt.mp3"
    bad_file.write_bytes(b"not valid audio bytes at all")
    with pytest.raises(ServiceError) as exc_bad:
        decode_audio(str(bad_file))
    assert exc_bad.value.status_code == 422

    silent_mp4 = tmp_path / "video_only.mp4"
    _write_encoded_file(silent_mp4, "mp4", "", duration_s=0.5, include_video=True)
    with pytest.raises(ServiceError) as exc_no_audio:
        decode_audio(str(silent_mp4))
    assert exc_no_audio.value.status_code == 422
    assert "audio stream" in str(exc_no_audio.value).lower()
