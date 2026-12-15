from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.errors import ServiceError
from app.security import verify_internal
from app.services.llm_service import summarize_meeting

router = APIRouter()


class SummarizeRequest(BaseModel):
    meetingId: str
    userId: str


@router.post("/summarize")
def summarize(body: SummarizeRequest, _: None = Depends(verify_internal)):
    try:
        return summarize_meeting(body.meetingId, body.userId)
    except ServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
