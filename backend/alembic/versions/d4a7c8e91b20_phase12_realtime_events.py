"""persisted workflow realtime events

Revision ID: d4a7c8e91b20
Revises: c2d8e1a4f6b0
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "d4a7c8e91b20"
down_revision: Union[str, None] = "c2d8e1a4f6b0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "workflow_executions",
        sa.Column("correlation_id", sa.String(length=64), nullable=True),
    )
    op.create_index(
        "ix_workflow_executions_correlation_id",
        "workflow_executions",
        ["correlation_id"],
    )
    op.create_table(
        "workflow_events",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("workflow_id", sa.Uuid(), nullable=False),
        sa.Column("execution_id", sa.Uuid(), nullable=True),
        sa.Column("correlation_id", sa.String(length=120), nullable=True),
        sa.Column("event_type", sa.String(length=40), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=True),
        sa.Column("step_id", sa.String(length=120), nullable=True),
        sa.Column("agent_execution_id", sa.String(length=120), nullable=True),
        sa.Column("agent_role", sa.String(length=40), nullable=True),
        sa.Column("from_agent", sa.String(length=40), nullable=True),
        sa.Column("to_agent", sa.String(length=40), nullable=True),
        sa.Column("approval_id", sa.Uuid(), nullable=True),
        sa.Column("error_code", sa.String(length=80), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "event_type IN ('workflow.created', 'workflow.published', "
            "'execution.queued', 'execution.started', 'step.started', "
            "'step.completed', 'step.failed', 'agent.handoff', "
            "'approval.requested', 'workflow.paused', 'workflow.resumed', "
            "'workflow.completed', 'workflow.failed', 'workflow.cancelled')",
            name="ck_workflow_events_type",
        ),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["execution_id"], ["workflow_executions.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_workflow_events_owner_workflow_id",
        "workflow_events",
        ["owner_id", "workflow_id", "id"],
    )
    op.create_index(
        "ix_workflow_events_owner_execution_id",
        "workflow_events",
        ["owner_id", "execution_id", "id"],
    )
    op.create_index(
        "ix_workflow_events_correlation",
        "workflow_events",
        ["owner_id", "workflow_id", "correlation_id", "id"],
    )


def downgrade() -> None:
    op.drop_index("ix_workflow_events_correlation", table_name="workflow_events")
    op.drop_index("ix_workflow_events_owner_execution_id", table_name="workflow_events")
    op.drop_index("ix_workflow_events_owner_workflow_id", table_name="workflow_events")
    op.drop_table("workflow_events")
    op.drop_index(
        "ix_workflow_executions_correlation_id",
        table_name="workflow_executions",
    )
    op.drop_column("workflow_executions", "correlation_id")
