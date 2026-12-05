import hashlib
import logging
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models import User, Workflow, WorkflowEvent, WorkflowExecution
from app.schemas.events import EventType

logger = logging.getLogger(__name__)


def correlation_id_for(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def record_workflow_event(
    db: Session,
    *,
    owner_id: UUID,
    workflow_id: UUID,
    event_type: EventType,
    execution_id: UUID | None = None,
    correlation_id: str | None = None,
    status: str | None = None,
    step_id: str | None = None,
    agent_execution_id: str | None = None,
    agent_role: str | None = None,
    from_agent: str | None = None,
    to_agent: str | None = None,
    approval_id: UUID | None = None,
    error_code: str | None = None,
) -> WorkflowEvent:
    workflow_exists = db.scalar(
        select(Workflow.id)
        .where(Workflow.id == workflow_id, Workflow.owner_id == owner_id)
        .with_for_update()
    )
    if workflow_exists is None:
        raise ValueError("Cannot record an event for a missing or unowned workflow.")

    event = WorkflowEvent(
        owner_id=owner_id,
        workflow_id=workflow_id,
        execution_id=execution_id,
        correlation_id=correlation_id,
        event_type=event_type,
        status=status,
        step_id=step_id,
        agent_execution_id=agent_execution_id,
        agent_role=agent_role,
        from_agent=from_agent,
        to_agent=to_agent,
        approval_id=approval_id,
        error_code=error_code,
    )
    db.add(event)
    logger.info(
        "Workflow event recorded.",
        extra={
            "event_type": event_type,
            "workflow_id": str(workflow_id),
            "execution_id": str(execution_id) if execution_id else None,
            "correlation_id": correlation_id,
            "step_id": step_id,
            "agent_execution_id": agent_execution_id,
        },
    )
    return event


def list_events_after(
    db: Session,
    user: User,
    *,
    workflow_id: UUID,
    after_id: int,
    limit: int = 100,
    execution: WorkflowExecution | None = None,
) -> list[WorkflowEvent]:
    statement = select(WorkflowEvent).where(
        WorkflowEvent.owner_id == user.id,
        WorkflowEvent.workflow_id == workflow_id,
        WorkflowEvent.id > after_id,
    )
    if execution is not None:
        event_scope = [WorkflowEvent.execution_id == execution.id]
        if execution.correlation_id is not None:
            event_scope.append(
                WorkflowEvent.correlation_id == execution.correlation_id
            )
        statement = statement.where(
            or_(*event_scope)
        )
    return list(
        db.scalars(statement.order_by(WorkflowEvent.id).limit(limit)).all()
    )
