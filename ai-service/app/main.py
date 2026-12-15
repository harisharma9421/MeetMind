import logging

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse

from app.errors import ServiceError
from app.routes.assistant import router as assistant_router
from app.routes.health import router as health_router
from app.routes.index import router as index_router
from app.routes.summarize import router as summarize_router
from app.routes.transcribe import router as transcribe_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("meetmind.ai")

app = FastAPI(title="MeetMind AI Service", version="1.0.0")
app.include_router(health_router)
app.include_router(transcribe_router, prefix="/ai")
app.include_router(summarize_router, prefix="/ai")
app.include_router(index_router, prefix="/ai")
app.include_router(assistant_router, prefix="/ai")


@app.exception_handler(ServiceError)
async def service_error(_request, exc: ServiceError):
    return JSONResponse(status_code=exc.status_code, content={"detail": str(exc)})


@app.exception_handler(Exception)
async def unexpected_error(request, exc: Exception):
    if isinstance(exc, HTTPException):
        raise exc
    logger.exception("Unexpected AI service error on %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": "The AI service encountered an unexpected error."})
