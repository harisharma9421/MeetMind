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
