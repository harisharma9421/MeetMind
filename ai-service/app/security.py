import hmac

from fastapi import Header, HTTPException

from app.config import settings


def verify_internal(x_internal_key: str = Header(default="")):
    """Only the Node API, which already checked the user's JWT, may call this service."""
    expected = settings.internal_api_key
    provided = x_internal_key or ""
    if not expected or not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=401, detail="Unauthorized AI service request.")
