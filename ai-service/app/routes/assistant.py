from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.agents.meeting_agent import answer_question
from app.errors import ServiceError
from app.security import verify_internal

router = APIRouter()


class HistoryMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    userId: str
    message: str
    history: list[HistoryMessage] = Field(default_factory=list)
    workspaceId: str | None = None
    meetingId: str | None = None


@router.post("/assistant/chat")
def chat(body: ChatRequest, _: None = Depends(verify_internal)):
    history = [
        {"role": item.role, "content": item.content}
        for item in body.history
        if item.role in {"user", "assistant"} and item.content.strip()
    ]
    try:
        return answer_question(
            body.userId,
            body.message,
            history,
            workspace_id=body.workspaceId,
            meeting_id=body.meetingId,
        )
    except ServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
