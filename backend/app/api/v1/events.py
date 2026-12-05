import asyncio
import time
from collections.abc import AsyncIterator
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user, get_db, get_user_from_access_token
from app.core.errors import APIError
from app.models import User, Workflow, WorkflowExecution
from app.schemas.events import WorkflowEventRead
from app.services.events import list_events_after

router = APIRouter(prefix="/events", tags=["events"])


@router.get("/stream")
async def stream_events(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    execution_id: UUID | None = Query(default=None),
    workflow_id: UUID | None = Query(default=None),
    after: int = Query(default=0, ge=0),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
) -> StreamingResponse:
    if (execution_id is None) == (workflow_id is None):
        raise APIError(
            422,
            "event_stream_target_required",
            "Specify exactly one workflow_id or execution_id.",
        )

    execution: WorkflowExecution | None = None
    if execution_id is not None:
        execution = db.scalar(
            select(WorkflowExecution).where(
                WorkflowExecution.id == execution_id,
                WorkflowExecution.owner_id == user.id,
            )
        )
        if execution is None:
            raise APIError(404, "workflow_execution_not_found", "Workflow execution not found.")
        workflow_id = execution.workflow_id
    elif db.scalar(
        select(Workflow.id).where(
            Workflow.id == workflow_id,
            Workflow.owner_id == user.id,
        )
    ) is None:
        raise APIError(404, "workflow_not_found", "Workflow not found.")

    cursor = after
    if last_event_id is not None:
        try:
            cursor = int(last_event_id)
        except ValueError:
            raise APIError(400, "invalid_event_cursor", "Last-Event-ID must be an integer.") from None
        if cursor < 0:
            raise APIError(400, "invalid_event_cursor", "Last-Event-ID must be non-negative.")

    session_factory = request.app.state.session_factory
    if session_factory is None:
        raise APIError(503, "database_unavailable", "Event streaming is unavailable.")

    authorization = request.headers.get("authorization", "")
    scheme, separator, access_token = authorization.partition(" ")
    if not separator or scheme.casefold() != "bearer":
        access_token = ""
    settings = request.app.state.settings

    def connection_is_authenticated(stream_db: Session) -> bool:
        current_user = get_user_from_access_token(stream_db, access_token, settings)
        return current_user is not None and current_user.id == user.id

    async def event_stream() -> AsyncIterator[str]:
        nonlocal cursor
        started = time.monotonic()
        last_heartbeat = started
        while time.monotonic() - started < 60:
            if await request.is_disconnected():
                return

            with session_factory() as stream_db:
                if not connection_is_authenticated(stream_db):
                    return
                events = list_events_after(
                    stream_db,
                    user,
                    workflow_id=workflow_id,
                    after_id=cursor,
                    execution=execution,
                )
                current_execution = (
                    stream_db.get(WorkflowExecution, execution_id)
                    if execution_id is not None
                    else None
                )

            for event in events:
                with session_factory() as auth_db:
                    if not connection_is_authenticated(auth_db):
                        return
                body = WorkflowEventRead.model_validate(event).model_dump_json()
                yield f"id: {event.id}\nevent: {event.event_type}\ndata: {body}\n\n"
                cursor = event.id

            terminal = current_execution is not None and current_execution.status in {
                "completed",
                "failed",
                "cancelled",
            }
            if terminal and not events:
                return

            now = time.monotonic()
            if now - last_heartbeat >= 15:
                yield ": keep-alive\n\n"
                last_heartbeat = now
            await asyncio.sleep(0.5)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )
