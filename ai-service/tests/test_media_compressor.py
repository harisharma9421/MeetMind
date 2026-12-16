"""Tests for lossless PyAV FLAC media compression (>100 MB uploads without data loss)."""

from __future__ import annotations

import sys
from fractions import Fraction
from pathlib import Path

import av
import numpy as np
import pytest
from fastapi.testclient import TestClient
from scipy.io import wavfile

AI_ROOT = Path(__file__).resolve().parents[1]
if str(AI_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_ROOT))

from app.config import settings  # noqa: E402
from app.errors import ServiceError  # noqa: E402
from app.main import app  # noqa: E402
from app.services.audio_decoder import decode_audio_with_metadata  # noqa: E402
from app.services.media_compressor import compress_media_if_needed  # noqa: E402

client = TestClient(app)


def _write_mp4_with_video(path: Path, sample_rate: int = 24000, duration_s: float = 2.0) -> np.ndarray:
    t = np.linspace(0, duration_s, int(sample_rate * duration_s), endpoint=False, dtype=np.float32)
    mono = 0.35 * np.sin(2.0 * np.pi * 440.0 * t)
    stereo = np.column_stack([mono, 0.7 * mono]).astype(np.float32)
    rng = np.random.default_rng(7)

    with av.open(str(path), mode="w", format="mp4") as container:
        vstream = container.add_stream("mpeg4", rate=10)
        vstream.cctx.width = 320
        vstream.cctx.height = 240
        vstream.cctx.pix_fmt = "yuv420p"
        vstream.cctx.time_base = Fraction(1, 10)
        vstream.time_base = Fraction(1, 10)

        astream = container.add_stream("mp3", rate=sample_rate)
        astream.cctx.layout = "stereo"
        astream.cctx.time_base = Fraction(1, sample_rate)
        astream.time_base = Fraction(1, sample_rate)

        pcm = np.ascontiguousarray(stereo.T)
        audio_offset = 0
        total_vframes = int(duration_s * 10)
        for idx in range(total_vframes):
            arr = rng.integers(0, 255, (240, 320, 3), dtype=np.uint8)
            vframe = av.VideoFrame.from_ndarray(arr, format="rgb24").reformat(format="yuv420p")
            vframe.pts = idx
            for pkt in vstream.encode(vframe):
                container.mux(pkt)

            target_samples = min(pcm.shape[1], int((idx + 1) * sample_rate / 10))
            while audio_offset < target_samples:
                seg = np.ascontiguousarray(pcm[:, audio_offset:audio_offset + 1152])
                aframe = av.AudioFrame.from_ndarray(seg, format="fltp", layout="stereo")
                aframe.sample_rate = sample_rate
                aframe.pts = audio_offset
                audio_offset += seg.shape[1]
                for pkt in astream.encode(aframe):
                    container.mux(pkt)

        for pkt in vstream.encode(None):
            container.mux(pkt)
        for pkt in astream.encode(None):
            container.mux(pkt)

    return stereo


def test_passthru_under_limit_does_not_reencode(tmp_path: Path):
    src = tmp_path / "small.wav"
    sr = 16000
    t = np.linspace(0, 1.0, sr, endpoint=False)
    samples = (np.sin(2 * np.pi * 440 * t) * 16000).astype(np.int16)
    wavfile.write(str(src), sr, samples)

    res = compress_media_if_needed(src, target_max_mb=100.0, output_dir=tmp_path)
    assert res.compressed is False
    assert res.strategy == "passthru"
    assert res.output_path == src


def test_compresses_over_100mb_wav_losslessly_with_zero_data_loss(tmp_path: Path):
    """Create a genuine >100 MB WAV file and compress it below 100 MB losslessly."""
    src = tmp_path / "over_100mb.wav"
    sr = 44100
    # 1 second tiled 600 times -> 600s (~10 min) stereo int16 PCM = ~105.8 MB (> 100 MB).
    one_sec_t = np.linspace(0, 1.0, sr, endpoint=False)
    tone = (np.sin(2 * np.pi * 440 * one_sec_t) * 14000).astype(np.int16)
    one_sec_stereo = np.column_stack([tone, (tone // 2).astype(np.int16)])
    full_stereo = np.tile(one_sec_stereo, (600, 1))
    wavfile.write(str(src), sr, full_stereo)

    orig_size = src.stat().st_size
    assert orig_size > 100 * 1024 * 1024

    res = compress_media_if_needed(src, target_max_mb=100.0, output_dir=tmp_path)
    assert res.compressed is True
    assert res.codec == "flac"
    assert res.strategy == "lossless_flac_native"
    assert res.compressed_size_bytes < 100 * 1024 * 1024
    assert res.sample_rate == sr
    assert res.channels == 2
    assert res.duration_seconds == pytest.approx(600.0, abs=0.05)

    # Read compressed FLAC directly back via PyAV and verify bit-exact stereo match!
    with av.open(str(res.output_path)) as vc:
        chunks = [fr.to_ndarray().reshape(-1, 2) for fr in vc.decode(audio=0)]
    decoded_stereo = np.concatenate(chunks, axis=0)
    assert decoded_stereo.shape == full_stereo.shape
    assert np.array_equal(decoded_stereo, full_stereo)


def test_strips_video_and_preserves_audio_duration(tmp_path: Path):
    mp4_path = tmp_path / "meeting_video.mp4"
    _write_mp4_with_video(mp4_path, sample_rate=24000, duration_s=2.0)

    before_audio = decode_audio_with_metadata(str(mp4_path))
    res = compress_media_if_needed(mp4_path, target_max_mb=0.25, output_dir=tmp_path)
    assert res.compressed is True
    assert res.codec == "flac"
    assert res.output_path.suffix == ".flac"
    assert res.compressed_size_bytes < res.original_size_bytes

    after_audio = decode_audio_with_metadata(str(res.output_path))
    assert after_audio.duration_seconds == pytest.approx(before_audio.duration_seconds, abs=0.05)


def test_falls_back_to_16k_mono_flac_and_rejects_impossible_target(tmp_path: Path):
    src = tmp_path / "stereo_noise.wav"
    rng = np.random.default_rng(42)
    sr = 48000
    # 2 seconds of stereo pseudorandom signal (~384 KB WAV)
    pcm = rng.integers(-20000, 20000, size=(sr * 2, 2), dtype=np.int16)
    wavfile.write(str(src), sr, pcm)

    # Choose target between 16k mono FLAC (~110 KB) and 48k stereo FLAC (~310 KB)
    res = compress_media_if_needed(src, target_max_mb=0.20, output_dir=tmp_path)
    assert res.compressed is True
    assert res.strategy == "lossless_flac_16k_mono"
    assert res.sample_rate == 16000
    assert res.channels == 1
    assert res.duration_seconds == pytest.approx(2.0, abs=0.05)

    # Unrealistically tiny target (1 KB) cannot fit lossless audio without data loss -> explicit 400 error.
    with pytest.raises(ServiceError) as exc:
        compress_media_if_needed(src, target_max_mb=0.001, output_dir=tmp_path)
    assert exc.value.status_code == 400


def test_compress_endpoint_streams_lossless_flac(tmp_path: Path):
    src = tmp_path / "api_input.wav"
    sr = 16000
    t = np.linspace(0, 2.0, sr * 2, endpoint=False)
    samples = (np.sin(2 * np.pi * 300 * t) * 16000).astype(np.int16)
    wavfile.write(str(src), sr, samples)

    orig_key = settings.internal_api_key
    settings.internal_api_key = "test-compress-key"
    try:
        with src.open("rb") as fh:
            resp = client.post(
                "/ai/compress",
                headers={"x-internal-key": "test-compress-key"},
                data={"target_max_mb": "0.05"},
                files={"file": ("api_input.wav", fh, "audio/wav")},
            )
        assert resp.status_code == 200
        assert resp.headers.get("x-compressed") == "true"
        assert resp.headers.get("x-compression-codec") == "flac"
        assert len(resp.content) > 100

        out_flac = tmp_path / "returned.flac"
        out_flac.write_bytes(resp.content)
        decoded = decode_audio_with_metadata(str(out_flac))
        assert decoded.duration_seconds == pytest.approx(2.0, abs=0.05)
    finally:
        settings.internal_api_key = orig_key


def test_long_recording_skips_stage1_and_compresses_in_single_pass(tmp_path: Path, monkeypatch):
    src = tmp_path / "stereo_tone.wav"
    sr = 44100
    t = np.linspace(0, 4.0, sr * 4, endpoint=False)
    tone = (np.sin(2 * np.pi * 440 * t) * 14000).astype(np.int16)
    wavfile.write(str(src), sr, np.column_stack([tone, tone]))

    from app.services import media_compressor as mc

    calls: list[tuple[int, int]] = []
    real_transcode = mc._transcode_stream_to_flac

    def spy_transcode(*args, **kwargs):
        calls.append((kwargs["target_rate"], kwargs["target_channels"]))
        return real_transcode(*args, **kwargs)

    monkeypatch.setattr(mc, "_transcode_stream_to_flac", spy_transcode)
    # Estimated native 44.1kHz stereo FLAC (~317 KB) > 0.85 * 0.25 MB (~223 KB) -> skips directly to 16k mono.
    res = mc.compress_media_if_needed(src, target_max_mb=0.25, output_dir=tmp_path)
    assert res.compressed is True
    assert res.strategy == "lossless_flac_16k_mono"
    assert res.duration_seconds == pytest.approx(4.0, abs=0.05)
    assert calls == [(16000, 1)]
