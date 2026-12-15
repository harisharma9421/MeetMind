import logging
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse

from app.config import settings
from app.errors import ServiceError
from app.routes.assistant import router as assistant_router
from app.routes.evaluate import router as evaluate_router
from app.routes.health import router as health_router
from app.routes.index import router as index_router
from app.routes.summarize import router as summarize_router
from app.routes.transcribe import router as transcribe_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("meetmind.ai")

app = FastAPI(title="MeetMind AI Service", version="2.0.0")


@app.on_event("startup")
def cleanup_stale_temp_files():
    temp_dir = Path(settings.temp_dir)
    if not temp_dir.exists():
        return
    cutoff = time.time() - 3600
    for item in temp_dir.iterdir():
        if item.is_file():
            try:
                if item.stat().st_mtime < cutoff:
                    item.unlink(missing_ok=True)
            except OSError:
                pass


app.include_router(health_router)
app.include_router(transcribe_router, prefix="/ai")
app.include_router(summarize_router, prefix="/ai")
app.include_router(index_router, prefix="/ai")
app.include_router(assistant_router, prefix="/ai")
app.include_router(evaluate_router, prefix="/ai")


@app.exception_handler(ServiceError)
async def service_error(_request, exc: ServiceError):
    return JSONResponse(status_code=exc.status_code, content={"detail": str(exc)})


@app.exception_handler(Exception)
async def unexpected_error(request, exc: Exception):
    if isinstance(exc, HTTPException):
        raise exc
    logger.exception("Unexpected AI service error on %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": "The AI service encountered an unexpected error."})
