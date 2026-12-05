from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class WorkflowEvent(Base):
    __tablename__ = "workflow_events"
    __table_args__ = (
        CheckConstraint(
            "event_type IN ('workflow.created', 'workflow.published', "
            "'execution.queued', 'execution.started', 'step.started', "
            "'step.completed', 'step.failed', 'agent.handoff', "
            "'approval.requested', 'workflow.paused', 'workflow.resumed', "
            "'workflow.completed', 'workflow.failed', 'workflow.cancelled')",
            name="ck_workflow_events_type",
        ),
        Index("ix_workflow_events_owner_workflow_id", "owner_id", "workflow_id", "id"),
        Index(
            "ix_workflow_events_owner_execution_id",
            "owner_id",
            "execution_id",
            "id",
        ),
        Index(
            "ix_workflow_events_correlation",
            "owner_id",
            "workflow_id",
            "correlation_id",
            "id",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    owner_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    workflow_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflows.id", ondelete="CASCADE"),
        nullable=False,
    )
    execution_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflow_executions.id", ondelete="CASCADE"),
    )
    correlation_id: Mapped[str | None] = mapped_column(String(120))
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str | None] = mapped_column(String(32))
    step_id: Mapped[str | None] = mapped_column(String(120))
    agent_execution_id: Mapped[str | None] = mapped_column(String(120))
    agent_role: Mapped[str | None] = mapped_column(String(40))
    from_agent: Mapped[str | None] = mapped_column(String(40))
    to_agent: Mapped[str | None] = mapped_column(String(40))
    approval_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True))
    error_code: Mapped[str | None] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
