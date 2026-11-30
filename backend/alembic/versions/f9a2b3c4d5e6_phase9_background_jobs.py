from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f9a2b3c4d5e6"
down_revision: Union[str, None] = "a8d6e1c9b420"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "workflow_schedules",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("workflow_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("schedule_type", sa.String(length=20), nullable=False),
        sa.Column("timezone", sa.String(length=64), server_default="UTC", nullable=False),
        sa.Column("cron_expression", sa.String(length=120)),
        sa.Column("interval_seconds", sa.Integer()),
        sa.Column("run_at", sa.DateTime(timezone=True)),
        sa.Column("trigger_data", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("enabled", sa.Boolean(), server_default=sa.text("1"), nullable=False),
        sa.Column("status", sa.String(length=20), server_default="enabled", nullable=False),
        sa.Column("next_run_at", sa.DateTime(timezone=True)),
        sa.Column("last_run_at", sa.DateTime(timezone=True)),
        sa.Column("last_execution_id", sa.Uuid()),
        sa.Column("end_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "schedule_type IN ('one_time', 'cron', 'interval')",
            name="ck_workflow_schedules_type",
        ),
        sa.CheckConstraint(
            "status IN ('enabled', 'disabled', 'completed')",
            name="ck_workflow_schedules_status",
        ),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["last_execution_id"], ["workflow_executions.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_workflow_schedules_owner_workflow",
        "workflow_schedules",
        ["owner_id", "workflow_id"],
    )
    op.create_index(
        "ix_workflow_schedules_due",
        "workflow_schedules",
        ["enabled", "next_run_at"],
    )

    op.create_table(
        "background_jobs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("workflow_execution_id", sa.Uuid()),
        sa.Column("job_key", sa.String(length=180), nullable=False),
        sa.Column("task_name", sa.String(length=120), nullable=False),
        sa.Column("status", sa.String(length=20), server_default="queued", nullable=False),
        sa.Column("attempt_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("max_attempts", sa.Integer(), server_default="3", nullable=False),
        sa.Column("next_retry_at", sa.DateTime(timezone=True)),
        sa.Column("error_code", sa.String(length=80)),
        sa.Column("error_message", sa.Text()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'retrying')",
            name="ck_background_jobs_status",
        ),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_execution_id"], ["workflow_executions.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("job_key", name="uq_background_jobs_job_key"),
    )
    op.create_index(
        "ix_background_jobs_owner_status",
        "background_jobs",
        ["owner_id", "status"],
    )
    op.create_index(
        "ix_background_jobs_execution",
        "background_jobs",
        ["workflow_execution_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_background_jobs_execution", table_name="background_jobs")
    op.drop_index("ix_background_jobs_owner_status", table_name="background_jobs")
    op.drop_table("background_jobs")
    op.drop_index("ix_workflow_schedules_due", table_name="workflow_schedules")
    op.drop_index("ix_workflow_schedules_owner_workflow", table_name="workflow_schedules")
    op.drop_table("workflow_schedules")
