"""Thread-safe model lifecycle cache preventing duplicate loading and repeated Hub requests."""

from __future__ import annotations

import logging
import threading
import time
from pathlib import Path
from typing import Any, Callable

from app.config import settings
from app.services.transcription_engine import (
    FASTER_WHISPER_REPOS,
    inspect_hardware,
    normalize_model_key,
    resolve_inference_target,
    to_transformers_model_id,
)

logger = logging.getLogger("meetmind.model_manager")


def is_model_cached(repo_id: str, cache_dir: str | None = None) -> bool:
    """Check local HF cache without hitting the network (prevents HTTP 404/200 probes)."""
    if Path(repo_id).exists():
        return True
    try:
        from huggingface_hub import hf_hub_download, snapshot_download
        if "faster-whisper" in repo_id.lower():
            kwargs: dict[str, Any] = {"repo_id": repo_id, "filename": "model.bin", "local_files_only": True}
            if cache_dir:
                kwargs["cache_dir"] = cache_dir
            hf_hub_download(**kwargs)
            return True
        kwargs = {"repo_id": repo_id, "local_files_only": True}
        if cache_dir:
            kwargs["cache_dir"] = cache_dir
        snapshot_download(**kwargs)
        return True
    except Exception:
        return False


class ModelManager:
    """Singleton thread-safe model manager with explicit lifecycle state & telemetry."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._key_locks: dict[str, threading.Lock] = {}
        self._models: dict[str, Any] = {}
        self._states: dict[str, dict[str, Any]] = {}
        self._recent_perf: dict[str, Any] | None = None

    def _get_key_lock(self, cache_key: str) -> threading.Lock:
        with self._lock:
            if cache_key not in self._key_locks:
                self._key_locks[cache_key] = threading.Lock()
            return self._key_locks[cache_key]

    def set_state(self, cache_key: str, state: str, **meta: Any) -> None:
        with self._lock:
            prev = self._states.get(cache_key, {})
            self._states[cache_key] = {**prev, "state": state, "updatedAt": time.time(), **meta}

    def record_recent_performance(self, perf: dict[str, Any]) -> None:
        with self._lock:
            self._recent_perf = perf

    def get_or_load(
        self,
        cache_key: str,
        repo_id: str,
        loader: Callable[[bool], Any],
        progress_cb: Callable[[dict[str, Any]], None] | None = None,
    ) -> tuple[Any, float, bool]:
        """Load once per process; reuse warmly across requests. Returns (model, load_seconds, was_cached_in_ram)."""
        if cache_key in self._models:
            return self._models[cache_key], 0.0, True

        key_lock = self._get_key_lock(cache_key)
        with key_lock:
            if cache_key in self._models:
                return self._models[cache_key], 0.0, True

            disk_cached = is_model_cached(repo_id, settings.model_cache_dir)
            if not disk_cached:
                self.set_state(cache_key, "downloading", repoId=repo_id)
                if progress_cb:
                    progress_cb({
                        "stage": "downloading_model",
                        "indeterminate": True,
                        "message": f"Downloading speech model ({repo_id}) on first use...",
                    })

            self.set_state(cache_key, "loading", repoId=repo_id)
            if progress_cb:
                progress_cb({
                    "stage": "loading_model",
                    "indeterminate": True,
                    "message": f"Loading model into memory ({cache_key})...",
                })

            t0 = time.perf_counter()
            try:
                model = loader(disk_cached)
            except Exception as exc:
                self.set_state(cache_key, "failed", repoId=repo_id, error=str(exc))
                raise

            load_seconds = round(time.perf_counter() - t0, 3)
            self._models[cache_key] = model
            self.set_state(
                cache_key,
                "ready",
                repoId=repo_id,
                loadSeconds=load_seconds,
                diskCached=disk_cached,
            )
            logger.info("Loaded model %s in %.2fs (disk_cached=%s)", cache_key, load_seconds, disk_cached)
            return model, load_seconds, False

    def unload_except(self, keep_key: str | None = None) -> int:
        """Release unused loaded models to keep RAM usage bounded on 8 GB hosts."""
        with self._lock:
            keys = [k for k in self._models if k != keep_key]
            for k in keys:
                del self._models[k]
                if k in self._states:
                    self._states[k]["state"] = "not_loaded"
            return len(keys)

    def status_snapshot(self) -> dict[str, Any]:
        hw = inspect_hardware()
        engine = settings.transcription_engine
        model_key = normalize_model_key(settings.whisper_model)
        device, compute_type = resolve_inference_target(
            settings.whisper_device,
            settings.whisper_compute_type,
            hw,
        )
        repo_id = (
            FASTER_WHISPER_REPOS.get(model_key, model_key)
            if engine == "faster_whisper"
            else to_transformers_model_id(model_key)
        )
        default_cache_key = f"{engine}:{model_key}:{device}:{compute_type}"

        with self._lock:
            states_copy = dict(self._states)
            loaded_keys = list(self._models.keys())
            recent = self._recent_perf

        active_state = states_copy.get(default_cache_key, {}).get("state")
        if not active_state:
            active_state = "cached_on_disk" if is_model_cached(repo_id, settings.model_cache_dir) else "not_loaded"

        return {
            "engine": engine,
            "defaultModel": model_key,
            "repoId": repo_id,
            "modelState": active_state,
            "loadedModels": loaded_keys,
            "device": device,
            "computeType": compute_type,
            "cpuThreads": settings.whisper_cpu_threads,
            "vadEnabled": settings.whisper_vad_enabled,
            "beamSize": settings.whisper_beam_size,
            "hardware": hw,
            "recentPerformance": recent,
        }


model_manager = ModelManager()
