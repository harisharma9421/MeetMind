"""Unit tests for Whisper array inference, segment normalization, and speaker alignment."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import numpy as np
from scipy.io import wavfile

from app.services.diarization_service import align_speakers_with_segments, diarize_audio
from app.services.whisper_service import transcribe_audio_detailed


def test_whisper_passes_numpy_array_without_ffmpeg(tmp_path: Path):
    wav_path = tmp_path / "meeting.wav"
    t = np.linspace(0, 2.0, 32000, endpoint=False, dtype=np.float32)
    pcm = (0.3 * np.sin(2 * np.pi * 300 * t) * 32767).astype(np.int16)
    wavfile.write(str(wav_path), 16000, pcm)

    captured = {}

    def fake_pipeline(payload, **kwargs):
        captured["payload"] = payload
        captured["kwargs"] = kwargs
        return {
            "text": "Hello team. Let's review the release.",
            "chunks": [
                {"timestamp": (0.0, 0.9), "text": "Hello team."},
                {"timestamp": (0.95, 1.95), "text": "Let's review the release."},
            ],
        }

    with patch("app.services.whisper_service.get_pipeline", return_value=fake_pipeline):
        res = transcribe_audio_detailed(str(wav_path), language="en")

    assert isinstance(captured["payload"], dict)
    assert isinstance(captured["payload"]["array"], np.ndarray)
    assert captured["payload"]["sampling_rate"] == 16000
    assert captured["kwargs"]["return_timestamps"] is True
    assert len(res["segments"]) == 2
    assert res["segments"][0]["startTime"] == 0.0
    assert res["segments"][1]["endTime"] == 1.95
    assert res["decoder"] == "scipy"


def test_diarization_and_speaker_alignment():
    sr = 16000
    t = np.linspace(0, 3.0, 3 * sr, endpoint=False, dtype=np.float32)
    # Two distinct spectral profiles in first 1.5s vs second 1.5s
    part1 = 0.4 * np.sin(2 * np.pi * 180 * t[: int(1.5 * sr)])
    part2 = 0.4 * np.sin(2 * np.pi * 1200 * t[int(1.5 * sr) :])
    waveform = np.concatenate([part1, part2]).astype(np.float32)

    diar = diarize_audio(waveform, sr, expected_speakers=2)
    assert diar["available"] is True
    assert diar["speakerCount"] == 2

    segments = [
        {"segmentIndex": 0, "startTime": 0.1, "endTime": 1.2, "text": "First speaker talking."},
        {"segmentIndex": 1, "startTime": 1.7, "endTime": 2.8, "text": "Second speaker replying."},
    ]
    aligned = align_speakers_with_segments(segments, diar["turns"])
    assert aligned[0]["speakerLabel"] == "Speaker 1"
    assert aligned[1]["speakerLabel"] == "Speaker 2"


def test_quality_modes_and_model_manager_reuse(tmp_path: Path):
    from app.services.model_manager import ModelManager
    from app.services.whisper_service import resolve_transcription_options

    fast_opts = resolve_transcription_options(quality_mode="fast")
    assert fast_opts.model_key == "tiny"
    assert fast_opts.beam_size == 1
    assert fast_opts.vad_enabled is True
    assert fast_opts.word_timestamps is False

    hi_opts = resolve_transcription_options(quality_mode="high_accuracy")
    assert hi_opts.model_key == "small"
    assert hi_opts.beam_size == 2
    assert hi_opts.word_timestamps is True

    mgr = ModelManager()
    loads = {"count": 0}

    def fake_loader(disk_cached: bool):
        loads["count"] += 1
        return {"loaded": True, "diskCached": disk_cached}

    m1, _, ram1 = mgr.get_or_load("faster_whisper:tiny:cpu:int8", str(tmp_path), fake_loader)
    m2, _, ram2 = mgr.get_or_load("faster_whisper:tiny:cpu:int8", str(tmp_path), fake_loader)
    assert loads["count"] == 1
    assert m1 is m2
    assert ram1 is False
    assert ram2 is True


def test_faster_whisper_streaming_progress_and_cuda_fallback():
    from types import SimpleNamespace
    from app.services.faster_whisper_engine import transcribe_with_faster_whisper
    from app.services.model_manager import model_manager
    from app.services.transcription_engine import ResolvedTranscriptionOptions

    class FakeSegment:
        def __init__(self, start, end, text):
            self.start = start
            self.end = end
            self.text = text
            self.words = []

    class FakeModel:
        def transcribe(self, samples, **kwargs):
            assert kwargs["vad_filter"] is True
            assert kwargs["beam_size"] == 1
            return iter([
                FakeSegment(0.0, 2.5, "Welcome everyone."),
                FakeSegment(2.6, 5.0, "Let's finalize the roadmap."),
            ]), SimpleNamespace(language="en", language_probability=0.98)

    model_manager._models["faster_whisper:tiny:cpu:int8"] = FakeModel()
    events = []
    try:
        res = transcribe_with_faster_whisper(
            samples=np.zeros(16000 * 6, dtype=np.float32),
            duration_seconds=6.0,
            options=ResolvedTranscriptionOptions(
                engine="faster_whisper",
                quality_mode="fast",
                model_key="tiny",
                device="cpu",
                compute_type="int8",
                cpu_threads=4,
                num_workers=1,
                beam_size=1,
                vad_enabled=True,
                word_timestamps=False,
                language=None,
                task="transcribe",
            ),
            progress_cb=events.append,
        )
    finally:
        model_manager._models.pop("faster_whisper:tiny:cpu:int8", None)

    assert res["language"] == "en"
    assert len(res["segments"]) == 2
    assert "Welcome everyone." in res["transcript"]
    assert any(e.get("stage") == "transcribing_audio" for e in events)
    assert any(e.get("segment", {}).get("text") == "Welcome everyone." for e in events)


def test_transformers_fallback_avoids_deprecated_chunk_length_s():
    from app.services.model_manager import model_manager
    from app.services.transformers_engine import transcribe_with_transformers
    from app.services.transcription_engine import ResolvedTranscriptionOptions

    captured = {}

    def fake_tf_pipe(payload, **kwargs):
        captured["kwargs"] = kwargs
        return {"text": "Clean config test.", "chunks": [{"timestamp": (0.0, 1.2), "text": "Clean config test."}]}

    model_manager._models["transformers:base:cpu:float32"] = fake_tf_pipe
    try:
        res = transcribe_with_transformers(
            samples=np.zeros(16000 * 2, dtype=np.float32),
            duration_seconds=2.0,
            options=ResolvedTranscriptionOptions(
                engine="transformers",
                quality_mode="balanced",
                model_key="base",
                device="cpu",
                compute_type="float32",
                cpu_threads=4,
                num_workers=1,
                beam_size=1,
                vad_enabled=False,
                word_timestamps=False,
                language="en",
                task="transcribe",
            ),
        )
    finally:
        model_manager._models.pop("transformers:base:cpu:float32", None)

    assert "chunk_length_s" not in captured["kwargs"]
    assert "stride_length_s" not in captured["kwargs"]
    assert captured["kwargs"]["generate_kwargs"] == {"task": "transcribe", "language": "en"}
    assert res["transcript"] == "Clean config test."


def test_single_speaker_mode_and_volume_invariance():
    sr = 16000
    t = np.linspace(0, 4.0, 4 * sr, endpoint=False, dtype=np.float32)
    # Single vocal harmonic signal with dramatic volume shifts (0.2x -> 1.0x -> 0.4x)
    base_voice = (0.3 * np.sin(2 * np.pi * 210 * t) + 0.15 * np.sin(2 * np.pi * 420 * t)).astype(np.float32)
    varied = np.concatenate([
        base_voice[: sr] * 0.2,
        base_voice[sr : 2 * sr] * 1.0,
        base_voice[2 * sr :] * 0.4,
    ]).astype(np.float32)

    single_res = diarize_audio(varied, sr, speaker_mode="single")
    assert single_res["available"] is True
    assert single_res["engine"] == "single_speaker"
    assert single_res["speakerCount"] == 1
    assert all(turn["speakerLabel"] == "Speaker 1" for turn in single_res["turns"])

    auto_res = diarize_audio(varied, sr, speaker_mode="auto")
    assert auto_res["available"] is True
    assert auto_res["speakerCount"] == 1


def test_diarize_supports_exact_range_cumulative_overlap_and_explicit_failure():
    from app.config import settings

    sr = 16000
    t = np.linspace(0, 6.0, 6 * sr, endpoint=False, dtype=np.float32)
    # Construct 3 clearly distinct vocal-tract spectral signatures
    s1 = (0.35 * np.sin(2 * np.pi * 170 * t[: 2 * sr]) + 0.15 * np.sin(2 * np.pi * 510 * t[: 2 * sr])).astype(np.float32)
    s2 = (0.35 * np.sin(2 * np.pi * 620 * t[2 * sr : 4 * sr]) + 0.15 * np.sin(2 * np.pi * 1860 * t[2 * sr : 4 * sr])).astype(np.float32)
    s3 = (0.35 * np.sin(2 * np.pi * 1150 * t[4 * sr :]) + 0.15 * np.sin(2 * np.pi * 2300 * t[4 * sr :])).astype(np.float32)
    waveform = np.concatenate([s1, s2, s3]).astype(np.float32)

    exact3 = diarize_audio(waveform, sr, speaker_mode="exact", expected_speakers=3)
    assert exact3["available"] is True
    assert exact3["speakerCount"] == 3

    range_res = diarize_audio(waveform, sr, speaker_mode="range", min_speakers=2, max_speakers=4)
    assert range_res["available"] is True
    assert 2 <= range_res["speakerCount"] <= 4

    # Test cumulative overlap alignment (Speaker 2 has 2 short turns summing > Speaker 1's single turn)
    turns = [
        {"speakerKey": "SPEAKER_02", "speakerLabel": "Speaker 2", "startTime": 0.0, "endTime": 1.6},
        {"speakerKey": "SPEAKER_01", "speakerLabel": "Speaker 1", "startTime": 1.6, "endTime": 3.8},
        {"speakerKey": "SPEAKER_02", "speakerLabel": "Speaker 2", "startTime": 3.8, "endTime": 5.5},
    ]
    segs = [
        {"segmentIndex": 0, "startTime": 0.0, "endTime": 5.5, "text": "Mixed segment"},
        {"segmentIndex": 1, "startTime": 14.0, "endTime": 15.0, "text": "Far isolated text"},
    ]
    aligned = align_speakers_with_segments(segs, turns)
    # Speaker 2 total overlap = 1.6 + 1.7 = 3.3s > Speaker 1 = 2.2s
    assert aligned[0]["speakerKey"] == "SPEAKER_02"
    # Outside 5s nearest turn -> None (unattributed, never fabricated)
    assert aligned[1]["speakerKey"] is None

    # Disabled diarization reports unavailable cleanly without faking Speaker 1
    orig_enabled = settings.diarization_enabled
    settings.diarization_enabled = False
    try:
        disabled = diarize_audio(waveform, sr, speaker_mode="auto")
        assert disabled["available"] is False
        assert disabled["status"] == "unavailable"
        assert disabled["speakerCount"] == 0
    finally:
        settings.diarization_enabled = orig_enabled


