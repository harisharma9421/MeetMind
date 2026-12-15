from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.errors import ServiceError
from app.rag.store import delete_meeting, index_meeting
from app.security import verify_internal

router = APIRouter()


class IndexRequest(BaseModel):
    meetingId: str
    userId: str


@router.post("/index")
def create_index(body: IndexRequest, _: None = Depends(verify_internal)):
    try:
        return index_meeting(body.meetingId, body.userId)
    except ServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.delete("/index")
def remove_index(body: IndexRequest, _: None = Depends(verify_internal)):
    try:
        delete_meeting(body.meetingId, body.userId)
        return {"message": "Meeting vectors removed."}
    except ServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
