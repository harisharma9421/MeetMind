from __future__ import annotations

import logging
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path

import av

from app.config import settings
from app.errors import ServiceError

logger = logging.getLogger("meetmind.media_compressor")


@dataclass(frozen=True)
class CompressionResult:
    """Metadata describing a passthrough or lossless FLAC compression result."""

    output_path: Path
    compressed: bool
    original_size_bytes: int
    compressed_size_bytes: int
    duration_seconds: float
    sample_rate: int
    channels: int
    codec: str
    strategy: str


def _resolve_target_layout(orig_channels: int, force_mono: bool = False) -> tuple[str, int]:
    if force_mono or orig_channels <= 1:
        return "mono", 1
    return "stereo", 2


def _probe_audio_stream(source_path: Path) -> tuple[int, int, str, float]:
    try:
        container = av.open(str(source_path))
    except av.AVError as exc:
        raise ServiceError(f"Could not open media file for compression: {exc}", 400) from exc

    try:
        if not container.streams.audio:
            raise ServiceError("No audio stream was found in the uploaded media file.", 400)
        stream = container.streams.audio[0]
        rate = int(stream.cctx.rate or 16000)
        channels = int(stream.cctx.channels or stream.channels or 1)
        codec_name = str(stream.codec_context.name or "unknown")
        duration_sec = 0.0
        if stream.duration and stream.time_base:
            duration_sec = float(stream.duration * stream.time_base)
        elif container.duration and av.TIME_BASE:
            duration_sec = float(container.duration) / float(av.TIME_BASE)
        return rate, channels, codec_name, max(0.0, duration_sec)
    finally:
        container.close()


def _transcode_stream_to_flac(
    source_path: Path,
    dest_path: Path,
    *,
    target_rate: int,
    target_layout: str,
    target_channels: int,
) -> tuple[float, int]:
    """Stream-decode source audio via PyAV bundled libav and mux lossless FLAC frames."""
    in_container = None
    out_container = None
    total_samples = 0

    try:
        in_container = av.open(str(source_path))
        if not in_container.streams.audio:
            raise ServiceError("No audio stream was found in the uploaded media file.", 400)

        in_stream = in_container.streams.audio[0]
        out_container = av.open(str(dest_path), mode="w", format="flac")
        out_stream = out_container.add_stream("flac", rate=target_rate)
        out_stream.cctx.layout = target_layout
        out_stream.cctx.options = {"compression_level": "8"}

        resampler = av.audio.resampler.AudioResampler(
            format="s16",
            layout=target_layout,
            rate=target_rate,
        )

        for frame in in_container.decode(in_stream):
            for resampled in resampler.resample(frame):
                resampled.pts = total_samples
                total_samples += int(resampled.samples)
                for packet in out_stream.encode(resampled):
                    out_container.mux(packet)

        for resampled in resampler.resample(None):
            resampled.pts = total_samples
            total_samples += int(resampled.samples)
            for packet in out_stream.encode(resampled):
                out_container.mux(packet)

        for packet in out_stream.encode(None):
            out_container.mux(packet)
    except ServiceError:
        raise
    except av.AVError as exc:
        raise ServiceError(f"Lossless media compression failed: {exc}", 400) from exc
    finally:
        if out_container is not None:
            try:
                out_container.close()
            except Exception:
                pass
        if in_container is not None:
            try:
                in_container.close()
            except Exception:
                pass

    if total_samples <= 0 or not dest_path.exists() or dest_path.stat().st_size <= 0:
        raise ServiceError("Media compression produced an empty audio stream.", 400)

    duration_seconds = float(total_samples) / float(target_rate)
    return duration_seconds, target_channels


def compress_media_if_needed(
    source_path: str | Path,
    *,
    target_max_mb: float | None = None,
    output_dir: str | Path | None = None,
) -> CompressionResult:
    """Losslessly compress media exceeding target_max_mb to FLAC without dropping speech audio.

    Strategy:
    - Files <= target_max_mb pass through untouched (`compressed=False`).
    - Files > target_max_mb estimate whether native-rate/stereo lossless FLAC will fit below
      target_max_mb. When estimated size fits cleanly, encode Stage 1 (`lossless_flac_native`);
      for long multi-channel recordings (e.g. 57-min meetings) or if Stage 1 exceeds target_max_mb,
      encode 16 kHz mono lossless FLAC (`lossless_flac_16k_mono`) in a single pass with zero speech
      or timestamp truncation.
    """
    src = Path(source_path)
    if not src.exists():
        raise ServiceError("Uploaded file could not be located for compression.", 400)

    original_size = src.stat().st_size
    if original_size <= 0:
        raise ServiceError("The uploaded recording is empty.", 400)

    threshold_mb = float(settings.max_upload_mb if target_max_mb is None else target_max_mb)
    target_bytes = int(threshold_mb * 1024 * 1024)
    orig_rate, orig_channels, orig_codec, probed_duration = _probe_audio_stream(src)

    if original_size <= target_bytes:
        return CompressionResult(
            output_path=src,
            compressed=False,
            original_size_bytes=original_size,
            compressed_size_bytes=original_size,
            duration_seconds=probed_duration,
            sample_rate=orig_rate,
            channels=orig_channels,
            codec=orig_codec,
            strategy="passthru",
        )

    out_root = Path(output_dir or settings.temp_dir or tempfile.gettempdir())
    out_root.mkdir(parents=True, exist_ok=True)

    stage1_rate = min(orig_rate, 48000) if orig_rate > 0 else 16000
    stage1_layout, stage1_channels = _resolve_target_layout(orig_channels, force_mono=False)

    # Estimate whether native-rate/stereo FLAC will exceed target_bytes (typical FLAC ratio ~0.45 of s16 PCM).
    est_native_flac_bytes = probed_duration * stage1_rate * stage1_channels * 2 * 0.45
    skip_stage1_to_16k_mono = (
        probed_duration > 0
        and (stage1_rate > 16000 or stage1_channels > 1)
        and est_native_flac_bytes > (target_bytes * 0.85)
    )

    if not skip_stage1_to_16k_mono:
        stage1_path = out_root / f"compressed-{uuid.uuid4()}.flac"
        try:
            duration_sec, out_channels = _transcode_stream_to_flac(
                src,
                stage1_path,
                target_rate=stage1_rate,
                target_layout=stage1_layout,
                target_channels=stage1_channels,
            )
            stage1_size = stage1_path.stat().st_size

            if stage1_size <= target_bytes:
                logger.info(
                    "Lossless compression succeeded (native FLAC): %.2f MB -> %.2f MB (%.2fs)",
                    original_size / (1024 * 1024),
                    stage1_size / (1024 * 1024),
                    duration_sec,
                )
                return CompressionResult(
                    output_path=stage1_path,
                    compressed=True,
                    original_size_bytes=original_size,
                    compressed_size_bytes=stage1_size,
                    duration_seconds=duration_sec,
                    sample_rate=stage1_rate,
                    channels=out_channels,
                    codec="flac",
                    strategy="lossless_flac_native",
                )

            stage1_path.unlink(missing_ok=True)
            if stage1_rate == 16000 and stage1_channels == 1:
                raise ServiceError(
                    f"Even after lossless FLAC compression ({stage1_size / (1024 * 1024):.1f} MB), "
                    f"this recording still exceeds the {threshold_mb:g} MB storage limit without truncating speech.",
                    400,
                )
        except Exception:
            stage1_path.unlink(missing_ok=True)
            raise

    # 16 kHz mono lossless FLAC preserves 100% of spoken audio without clipping or truncating (~5-8 MB/hr for speech).
    stage2_path = out_root / f"compressed-16k-{uuid.uuid4()}.flac"
    try:
        duration_2, out_channels_2 = _transcode_stream_to_flac(
            src,
            stage2_path,
            target_rate=16000,
            target_layout="mono",
            target_channels=1,
        )
        stage2_size = stage2_path.stat().st_size

        if stage2_size <= target_bytes:
            logger.info(
                "Lossless compression succeeded (16 kHz mono FLAC): %.2f MB -> %.2f MB (%.2fs)",
                original_size / (1024 * 1024),
                stage2_size / (1024 * 1024),
                duration_2,
            )
            return CompressionResult(
                output_path=stage2_path,
                compressed=True,
                original_size_bytes=original_size,
                compressed_size_bytes=stage2_size,
                duration_seconds=duration_2,
                sample_rate=16000,
                channels=out_channels_2,
                codec="flac",
                strategy="lossless_flac_16k_mono",
            )

        stage2_path.unlink(missing_ok=True)
        raise ServiceError(
            f"Even after lossless 16 kHz mono FLAC compression ({stage2_size / (1024 * 1024):.1f} MB), "
            f"this recording still exceeds the {threshold_mb:g} MB storage limit without truncating speech.",
            400,
        )
    except Exception:
        stage2_path.unlink(missing_ok=True)
        raise
