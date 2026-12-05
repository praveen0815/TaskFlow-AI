from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict


EventType = Literal[
    "workflow.created",
    "workflow.published",
    "execution.queued",
    "execution.started",
    "step.started",
    "step.completed",
    "step.failed",
    "agent.handoff",
    "approval.requested",
    "workflow.paused",
    "workflow.resumed",
    "workflow.completed",
    "workflow.failed",
    "workflow.cancelled",
]


class WorkflowEventRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    event_type: EventType
    workflow_id: UUID
    execution_id: UUID | None
    correlation_id: str | None
    status: str | None
    step_id: str | None
    agent_execution_id: str | None
    agent_role: str | None
    from_agent: str | None
    to_agent: str | None
    approval_id: UUID | None
    error_code: str | None
    created_at: datetime
