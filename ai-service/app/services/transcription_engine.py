"""Hardware inspection, compute-type negotiation, and transcription quality presets."""

from __future__ import annotations

import os
import platform
import sys
from dataclasses import dataclass
from typing import Any, Callable

ProgressCallback = Callable[[dict[str, Any]], None]

MODEL_ALIASES = {
    "tiny": "tiny",
    "openai/whisper-tiny": "tiny",
    "base": "base",
    "openai/whisper-base": "base",
    "small": "small",
    "openai/whisper-small": "small",
    "medium": "medium",
    "openai/whisper-medium": "medium",
    "large-v3": "large-v3",
    "openai/whisper-large-v3": "large-v3",
    "large-v3-turbo": "large-v3-turbo",
    "openai/whisper-large-v3-turbo": "large-v3-turbo",
}

TRANSFORMERS_MODEL_IDS = {
    "tiny": "openai/whisper-tiny",
    "base": "openai/whisper-base",
    "small": "openai/whisper-small",
    "medium": "openai/whisper-medium",
    "large-v3": "openai/whisper-large-v3",
    "large-v3-turbo": "openai/whisper-large-v3-turbo",
}

FASTER_WHISPER_REPOS = {
    "tiny": "Systran/faster-whisper-tiny",
    "base": "Systran/faster-whisper-base",
    "small": "Systran/faster-whisper-small",
    "medium": "Systran/faster-whisper-medium",
    "large-v3": "Systran/faster-whisper-large-v3",
    "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
}

QUALITY_MODES: dict[str, dict[str, Any]] = {
    "fast": {
        "model": "tiny",
        "beam_size": 1,
        "vad_enabled": True,
        "word_timestamps": False,
        "default_diarize": False,
        "description": "Fast CPU INT8 mode (Whisper Tiny + VAD)",
    },
    "balanced": {
        "model": "base",
        "beam_size": 1,
        "vad_enabled": True,
        "word_timestamps": False,
        "default_diarize": True,
        "description": "Balanced CPU INT8 mode (Whisper Base + VAD)",
    },
    "high_accuracy": {
        "model": "small",
        "beam_size": 2,
        "vad_enabled": True,
        "word_timestamps": True,
        "default_diarize": True,
        "description": "High-accuracy mode (Whisper Small + beam 2 + word timestamps)",
    },
}


def normalize_model_key(model_name: str | None) -> str:
    raw = (model_name or "base").strip()
    if raw in MODEL_ALIASES:
        return MODEL_ALIASES[raw]
    # Preserve custom/local converted CTranslate2 or HF model path if provided explicitly
    return raw


def to_transformers_model_id(model_name: str | None) -> str:
    key = normalize_model_key(model_name)
    return TRANSFORMERS_MODEL_IDS.get(key, model_name or "openai/whisper-base")


def inspect_hardware() -> dict[str, Any]:
    """Detect real CPU, RAM, CUDA/CTranslate2 device and compute capabilities."""
    logical_threads = os.cpu_count() or 2
    physical_cores = logical_threads
    ram_total_gb = None
    ram_avail_gb = None

    try:
        import psutil
        physical_cores = psutil.cpu_count(logical=False) or logical_threads
        mem = psutil.virtual_memory()
        ram_total_gb = round(mem.total / (1024 ** 3), 2)
        ram_avail_gb = round(mem.available / (1024 ** 3), 2)
    except Exception:
        pass

    ct2_installed = False
    cpu_compute_types: list[str] = ["float32"]
    cuda_compute_types: list[str] = []
    cuda_device_count = 0

    try:
        import ctranslate2
        ct2_installed = True
        cpu_compute_types = sorted(ctranslate2.get_supported_compute_types("cpu"))
        cuda_device_count = int(ctranslate2.get_cuda_device_count())
        if cuda_device_count > 0:
            try:
                cuda_compute_types = sorted(ctranslate2.get_supported_compute_types("cuda"))
            except Exception:
                cuda_compute_types = []
    except Exception:
        pass

    torch_mod = sys.modules.get("torch")
    torch_cuda = False
    gpu_name = None
    gpu_memory_gb = None
    if torch_mod is not None:
        try:
            torch_cuda = bool(torch_mod.cuda.is_available())
            if torch_cuda:
                props = torch_mod.cuda.get_device_properties(0)
                gpu_name = props.name
                gpu_memory_gb = round(props.total_memory / (1024 ** 3), 2)
        except Exception:
            pass

    cuda_runtime_ready = False
    if cuda_device_count > 0 and cuda_compute_types:
        if os.name == "nt":
            try:
                import ctypes
                ctypes.WinDLL("cublas64_12.dll")
                cuda_runtime_ready = True
            except OSError:
                cuda_runtime_ready = False
        else:
            cuda_runtime_ready = torch_cuda

    # Cap default CPU threads sensibly so OS, Postgres, Node, and React remain responsive
    recommended_threads = max(1, min(4, max(1, physical_cores // 2)))

    return {
        "cpuModel": platform.processor() or platform.machine(),
        "physicalCores": physical_cores,
        "logicalThreads": logical_threads,
        "recommendedCpuThreads": recommended_threads,
        "ramTotalGb": ram_total_gb,
        "ramAvailableGb": ram_avail_gb,
        "ctranslate2Installed": ct2_installed,
        "cpuSupportedComputeTypes": cpu_compute_types,
        "cudaDeviceCount": cuda_device_count,
        "cudaComputeTypes": cuda_compute_types,
        "cudaRuntimeReady": cuda_runtime_ready,
        "torchCudaAvailable": torch_cuda,
        "gpuName": gpu_name,
        "gpuMemoryGb": gpu_memory_gb,
    }


def resolve_inference_target(
    preferred_device: str,
    preferred_compute_type: str,
    hw: dict[str, Any] | None = None,
) -> tuple[str, str]:
    """Select verified device & compute type with safe CPU int8 default."""
    profile = hw or inspect_hardware()
    dev = (preferred_device or "auto").lower()
    comp = (preferred_compute_type or "auto").lower()

    if dev in {"auto", "cuda"} and profile["cudaDeviceCount"] > 0 and profile["cudaComputeTypes"]:
        # Prefer CUDA only when explicitly requested OR verified runtime (cuBLAS / PyTorch CUDA) is available
        if dev == "cuda" or profile.get("cudaRuntimeReady") or profile["torchCudaAvailable"]:
            if comp == "auto":
                for cand in ("float16", "int8_float16", "int8", "float32"):
                    if cand in profile["cudaComputeTypes"]:
                        return "cuda", cand
            elif comp in profile["cudaComputeTypes"]:
                return "cuda", comp

    cpu_types = profile["cpuSupportedComputeTypes"]
    if comp == "auto":
        for cand in ("int8", "int8_float32", "float32"):
            if cand in cpu_types:
                return "cpu", cand
        return "cpu", "float32"

    return "cpu", comp if comp in cpu_types else ("int8" if "int8" in cpu_types else "float32")


@dataclass
class ResolvedTranscriptionOptions:
    engine: str
    quality_mode: str
    model_key: str
    device: str
    compute_type: str
    cpu_threads: int
    num_workers: int
    beam_size: int
    vad_enabled: bool
    word_timestamps: bool
    language: str | None
    task: str
