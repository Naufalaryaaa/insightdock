import asyncio
import json
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import get_owned_workspace
from app.core.config import get_settings
from app.core.database import get_db
from app.core.telemetry import flush_telemetry
from app.models.entities import ChatMessage, ChatSession, Workspace
from app.schemas.api import ChatMessageResponse, ChatRequest, ChatSessionResponse
from app.services.router_agent import AgenticRouter

router = APIRouter(prefix="/workspaces/{workspace_id}/chat", tags=["chat"])


@router.get("/sessions", response_model=list[ChatSessionResponse])
async def list_sessions(
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(ChatSession)
        .where(ChatSession.workspace_id == workspace.id)
        .order_by(ChatSession.created_at.desc())
    )
    return [ChatSessionResponse.model_validate(s) for s in result.scalars().all()]


@router.get("/sessions/{session_id}/messages", response_model=list[ChatMessageResponse])
async def get_session_messages(
    session_id: UUID,
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    session_res = await db.execute(
        select(ChatSession).where(
            ChatSession.id == session_id,
            ChatSession.workspace_id == workspace.id,
        )
    )
    if not session_res.scalar_one_or_none():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chat session not found")

    msg_res = await db.execute(
        select(ChatMessage)
        .where(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.created_at.asc())
    )
    return [ChatMessageResponse.model_validate(m) for m in msg_res.scalars().all()]


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_session(
    session_id: UUID,
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    session_res = await db.execute(
        select(ChatSession).where(
            ChatSession.id == session_id,
            ChatSession.workspace_id == workspace.id,
        )
    )
    session = session_res.scalar_one_or_none()
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chat session not found")
    await db.delete(session)
    await db.commit()


@router.post("/stream")
async def stream_chat(
    payload: ChatRequest,
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    if payload.session_id:
        res = await db.execute(
            select(ChatSession).where(
                ChatSession.id == payload.session_id,
                ChatSession.workspace_id == workspace.id,
            )
        )
        session = res.scalar_one_or_none()
        if not session:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Chat session not found"
            )
    else:
        session = ChatSession(
            workspace_id=workspace.id,
            title=payload.message[:80],
        )
        db.add(session)
        await db.commit()
        await db.refresh(session)

    user_msg = ChatMessage(
        session_id=session.id,
        role="user",
        content=payload.message,
    )
    db.add(user_msg)
    await db.commit()

    agent = AgenticRouter(db=db, workspace_id=workspace.id, session_id=session.id)

    async def event_generator():
        yield f"data: {json.dumps({'type': 'session', 'session_id': str(session.id)})}\n\n"
        try:
            async for event in agent.stream_answer(
                question=payload.message, force_route=payload.force_route
            ):
                yield f"data: {json.dumps(event, default=str)}\n\n"
        finally:
            if get_settings().is_serverless:
                await asyncio.to_thread(flush_telemetry)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
