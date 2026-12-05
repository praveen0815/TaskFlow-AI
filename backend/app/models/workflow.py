from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    event,
    ForeignKey,
    ForeignKeyConstraint,
    inspect,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin


class Workflow(TimestampMixin, Base):
    __tablename__ = "workflows"
    __table_args__ = (
        UniqueConstraint("id", "owner_id", name="uq_workflows_id_owner"),
        CheckConstraint("current_version > 0", name="ck_workflows_current_version_positive"),
        CheckConstraint(
            "published_version IS NULL OR "
            "(published_version > 0 AND published_version <= current_version)",
            name="ck_workflows_published_version_range",
        ),
        Index("ix_workflows_owner_updated_at", "owner_id", "updated_at"),
        Index(
            "ix_workflows_owner_archived_updated",
            "owner_id",
            "archived_at",
            "updated_at",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    current_version: Mapped[int] = mapped_column(
        Integer,
        default=1,
        server_default=text("1"),
        nullable=False,
    )
    published_version: Mapped[int | None] = mapped_column(Integer)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    owner: Mapped["User"] = relationship(back_populates="workflows")
    versions: Mapped[list["WorkflowVersion"]] = relationship(
        back_populates="workflow",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    executions: Mapped[list["WorkflowExecution"]] = relationship(
        back_populates="workflow",
        foreign_keys=lambda: [WorkflowExecution.workflow_id, WorkflowExecution.owner_id],
        viewonly=True,
    )


class WorkflowVersion(TimestampMixin, Base):
    __tablename__ = "workflow_versions"
    __table_args__ = (
        UniqueConstraint("workflow_id", "version", name="uq_workflow_versions_workflow_version"),
        UniqueConstraint("workflow_id", "id", name="uq_workflow_versions_workflow_id"),
        CheckConstraint("version > 0", name="ck_workflow_versions_version_positive"),
        Index("ix_workflow_versions_workflow_id", "workflow_id"),
        Index("ix_workflow_versions_workflow_published", "workflow_id", "published_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    workflow_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflows.id", ondelete="CASCADE"),
        nullable=False,
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    definition: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    source_request: Mapped[str | None] = mapped_column(Text)
    generation_provider: Mapped[str | None] = mapped_column(String(40))
    published_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        active_history=True,
    )
    workflow: Mapped[Workflow] = relationship(back_populates="versions")
    executions: Mapped[list["WorkflowExecution"]] = relationship(
        back_populates="workflow_version",
        foreign_keys=lambda: [
            WorkflowExecution.workflow_id,
            WorkflowExecution.workflow_version_id,
        ],
        viewonly=True,
    )


@event.listens_for(WorkflowVersion, "before_update")
def prevent_published_version_updates(mapper, connection, version: WorkflowVersion) -> None:
    published_history = inspect(version).attrs.published_at.history
    was_published = bool(
        published_history.deleted and published_history.deleted[0] is not None
    )
    if was_published or (
        version.published_at is not None and not published_history.has_changes()
    ):
        raise ValueError("Published workflow versions are immutable.")


@event.listens_for(WorkflowVersion, "before_delete")
def prevent_published_version_deletion(mapper, connection, version: WorkflowVersion) -> None:
    if version.published_at is not None:
        raise ValueError("Published workflow versions cannot be deleted.")


class WorkflowExecution(TimestampMixin, Base):
    __tablename__ = "workflow_executions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued', 'running', 'paused', 'completed', 'failed', 'cancelled')",
            name="ck_workflow_executions_status",
        ),
        UniqueConstraint(
            "owner_id",
            "idempotency_key",
            name="uq_workflow_executions_owner_idempotency",
        ),
        ForeignKeyConstraint(
            ["workflow_id", "owner_id"],
            ["workflows.id", "workflows.owner_id"],
            ondelete="CASCADE",
            name="fk_workflow_executions_workflow_owner",
        ),
        ForeignKeyConstraint(
            ["workflow_id", "workflow_version_id"],
            ["workflow_versions.workflow_id", "workflow_versions.id"],
            ondelete="RESTRICT",
            name="fk_workflow_executions_workflow_version",
        ),
        Index("ix_workflow_executions_owner_created_at", "owner_id", "created_at"),
        Index("ix_workflow_executions_workflow_id", "workflow_id"),
        Index(
            "ix_workflow_executions_status_heartbeat",
            "status",
            "heartbeat_at",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    workflow_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        nullable=False,
    )
    workflow_version_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(
        String(20),
        default="queued",
        server_default="queued",
        nullable=False,
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(120))
    request_sha256: Mapped[str | None] = mapped_column(String(64))
    correlation_id: Mapped[str | None] = mapped_column(String(64), index=True)
    trigger_data: Mapped[dict[str, Any]] = mapped_column(
        JSON,
        default=dict,
        server_default=text("'{}'"),
        nullable=False,
    )
    checkpoint_data: Mapped[dict[str, Any]] = mapped_column(
        JSON,
        default=dict,
        server_default=text("'{}'"),
        nullable=False,
    )
    error_code: Mapped[str | None] = mapped_column(String(80))
    error_message: Mapped[str | None] = mapped_column(Text)
    active_duration_seconds: Mapped[float] = mapped_column(
        default=0,
        server_default=text("0"),
        nullable=False,
    )
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    run_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    owner: Mapped["User"] = relationship(back_populates="executions")
    workflow: Mapped[Workflow] = relationship(
        back_populates="executions",
        foreign_keys=[workflow_id, owner_id],
        viewonly=True,
    )
    workflow_version: Mapped[WorkflowVersion] = relationship(
        back_populates="executions",
        foreign_keys=[workflow_id, workflow_version_id],
        viewonly=True,
    )
    steps: Mapped[list["WorkflowStep"]] = relationship(
        back_populates="execution",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="WorkflowStep.step_order",
    )


class WorkflowStep(TimestampMixin, Base):
    __tablename__ = "workflow_steps"
    __table_args__ = (
        UniqueConstraint("execution_id", "step_key", name="uq_workflow_steps_execution_key"),
        UniqueConstraint("execution_id", "step_order", name="uq_workflow_steps_execution_order"),
        CheckConstraint("step_order >= 0", name="ck_workflow_steps_order_nonnegative"),
        CheckConstraint("attempt_count >= 0", name="ck_workflow_steps_attempt_count"),
        CheckConstraint(
            "status IN ('pending', 'ready', 'running', 'waiting_approval', "
            "'completed', 'failed', 'skipped', 'cancelled')",
            name="ck_workflow_steps_status",
        ),
        Index("ix_workflow_steps_execution_id", "execution_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    execution_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflow_executions.id", ondelete="CASCADE"),
        nullable=False,
    )
    step_key: Mapped[str] = mapped_column(String(120), nullable=False)
    step_order: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(
        String(20),
        default="pending",
        server_default="pending",
        nullable=False,
    )
    attempt_count: Mapped[int] = mapped_column(
        Integer,
        default=0,
        server_default=text("0"),
        nullable=False,
    )
    input_data: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    output_data: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    error_code: Mapped[str | None] = mapped_column(String(80))
    error_message: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    execution: Mapped[WorkflowExecution] = relationship(back_populates="steps")


class ApprovalRequest(TimestampMixin, Base):
    __tablename__ = "approval_requests"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'approved', 'rejected', 'expired', 'cancelled')",
            name="ck_approval_requests_status",
        ),
        CheckConstraint(
            "risk_classification IN ('read-only', 'low', 'moderate', 'high', 'restricted')",
            name="ck_approval_requests_risk",
        ),
        UniqueConstraint(
            "workflow_execution_id",
            "step_key",
            "status",
            name="uq_approval_requests_execution_step_status",
        ),
        Index("ix_approval_requests_owner_status", "owner_id", "status"),
        Index("ix_approval_requests_execution", "workflow_execution_id"),
        Index("ix_approval_requests_expires", "expires_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    workflow_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    workflow_execution_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflow_executions.id", ondelete="CASCADE"),
        nullable=False,
    )
    step_key: Mapped[str] = mapped_column(String(120), nullable=False)
    action_type: Mapped[str] = mapped_column(String(120), nullable=False)
    risk_classification: Mapped[str] = mapped_column(String(20), nullable=False)
    status: Mapped[str] = mapped_column(
        String(20),
        default="pending",
        server_default=text("'pending'"),
        nullable=False,
    )
    reason: Mapped[str | None] = mapped_column(Text)
    details: Mapped[dict[str, Any]] = mapped_column(
        JSON,
        default=dict,
        server_default=text("'{}'"),
        nullable=False,
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    resolved_by_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WorkflowSchedule(TimestampMixin, Base):
    __tablename__ = "workflow_schedules"
    __table_args__ = (
        CheckConstraint(
            "schedule_type IN ('one_time', 'cron', 'interval')",
            name="ck_workflow_schedules_type",
        ),
        CheckConstraint(
            "status IN ('enabled', 'disabled', 'completed')",
            name="ck_workflow_schedules_status",
        ),
        Index("ix_workflow_schedules_owner_workflow", "owner_id", "workflow_id"),
        Index("ix_workflow_schedules_due", "enabled", "next_run_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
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
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    schedule_type: Mapped[str] = mapped_column(String(20), nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), default="UTC", nullable=False)
    cron_expression: Mapped[str | None] = mapped_column(String(120))
    interval_seconds: Mapped[int | None] = mapped_column(Integer)
    run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    trigger_data: Mapped[dict[str, Any]] = mapped_column(
        JSON,
        default=dict,
        server_default=text("'{}'"),
        nullable=False,
    )
    enabled: Mapped[bool] = mapped_column(default=True, server_default=text("1"), nullable=False)
    status: Mapped[str] = mapped_column(
        String(20),
        default="enabled",
        server_default=text("'enabled'"),
        nullable=False,
    )
    next_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_execution_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflow_executions.id", ondelete="SET NULL"),
    )
    end_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class BackgroundJob(TimestampMixin, Base):
    __tablename__ = "background_jobs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'retrying')",
            name="ck_background_jobs_status",
        ),
        Index("ix_background_jobs_owner_status", "owner_id", "status"),
        Index("ix_background_jobs_execution", "workflow_execution_id"),
        UniqueConstraint("job_key", name="uq_background_jobs_job_key"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    workflow_execution_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflow_executions.id", ondelete="SET NULL"),
    )
    job_key: Mapped[str] = mapped_column(String(180), nullable=False)
    task_name: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(
        String(20),
        default="queued",
        server_default=text("'queued'"),
        nullable=False,
    )
    attempt_count: Mapped[int] = mapped_column(
        Integer,
        default=0,
        server_default=text("0"),
        nullable=False,
    )
    max_attempts: Mapped[int] = mapped_column(
        Integer,
        default=3,
        server_default=text("3"),
        nullable=False,
    )
    next_retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error_code: Mapped[str | None] = mapped_column(String(80))
    error_message: Mapped[str | None] = mapped_column(Text)


class WorkflowContext(TimestampMixin, Base):
    __tablename__ = "workflow_contexts"
    __table_args__ = (
        UniqueConstraint("owner_id", "workflow_id", name="uq_workflow_context_owner_workflow"),
        Index("ix_workflow_contexts_owner", "owner_id"),
        Index("ix_workflow_contexts_expires", "expires_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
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
    variables: Mapped[dict[str, Any]] = mapped_column(
        JSON,
        default=dict,
        server_default=text("'{}'"),
        nullable=False,
    )
    summary: Mapped[str] = mapped_column(Text, default="", server_default=text("''"), nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ExecutionContext(TimestampMixin, Base):
    __tablename__ = "execution_contexts"
    __table_args__ = (
        UniqueConstraint("owner_id", "workflow_execution_id", name="uq_execution_context_owner_execution"),
        Index("ix_execution_contexts_owner_workflow", "owner_id", "workflow_id"),
        Index("ix_execution_contexts_expires", "expires_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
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
    workflow_execution_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflow_executions.id", ondelete="CASCADE"),
        nullable=False,
    )
    data: Mapped[dict[str, Any]] = mapped_column(
        JSON,
        default=dict,
        server_default=text("'{}'"),
        nullable=False,
    )
    summary: Mapped[str] = mapped_column(Text, default="", server_default=text("''"), nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class StepContext(TimestampMixin, Base):
    __tablename__ = "step_contexts"
    __table_args__ = (
        UniqueConstraint(
            "owner_id",
            "workflow_execution_id",
            "step_key",
            name="uq_step_context_owner_execution_step",
        ),
        Index("ix_step_contexts_owner_execution", "owner_id", "workflow_execution_id"),
        Index("ix_step_contexts_expires", "expires_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    workflow_execution_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflow_executions.id", ondelete="CASCADE"),
        nullable=False,
    )
    step_key: Mapped[str] = mapped_column(String(120), nullable=False)
    input_data: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    output_data: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    summary: Mapped[str] = mapped_column(Text, default="", server_default=text("''"), nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AgentConversationContext(TimestampMixin, Base):
    __tablename__ = "agent_conversation_contexts"
    __table_args__ = (
        UniqueConstraint("owner_id", "trace_id", name="uq_agent_context_owner_trace"),
        Index("ix_agent_contexts_owner_workflow", "owner_id", "workflow_id"),
        Index("ix_agent_contexts_expires", "expires_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    workflow_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflows.id", ondelete="CASCADE"),
    )
    workflow_execution_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workflow_executions.id", ondelete="SET NULL"),
    )
    trace_id: Mapped[str] = mapped_column(String(120), nullable=False)
    messages: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON,
        default=list,
        server_default=text("'[]'"),
        nullable=False,
    )
    summary: Mapped[str] = mapped_column(Text, default="", server_default=text("''"), nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class UserContextPreference(TimestampMixin, Base):
    __tablename__ = "user_context_preferences"
    __table_args__ = (
        UniqueConstraint("owner_id", name="uq_user_context_preferences_owner"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    memory_enabled: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        server_default=text("1"),
        nullable=False,
    )
    retention_hours: Mapped[int] = mapped_column(
        Integer,
        default=168,
        server_default=text("168"),
        nullable=False,
    )
    max_context_entries: Mapped[int] = mapped_column(
        Integer,
        default=20,
        server_default=text("20"),
        nullable=False,
    )
    max_context_chars: Mapped[int] = mapped_column(
        Integer,
        default=32000,
        server_default=text("32000"),
        nullable=False,
    )
