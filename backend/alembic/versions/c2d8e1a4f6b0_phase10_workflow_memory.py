from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "c2d8e1a4f6b0"
down_revision: Union[str, None] = "f9a2b3c4d5e6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "workflow_contexts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("workflow_id", sa.Uuid(), nullable=False),
        sa.Column("variables", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("summary", sa.Text(), server_default="", nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner_id", "workflow_id", name="uq_workflow_context_owner_workflow"),
    )
    op.create_index("ix_workflow_contexts_owner", "workflow_contexts", ["owner_id"])
    op.create_index("ix_workflow_contexts_expires", "workflow_contexts", ["expires_at"])

    op.create_table(
        "execution_contexts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("workflow_id", sa.Uuid(), nullable=False),
        sa.Column("workflow_execution_id", sa.Uuid(), nullable=False),
        sa.Column("data", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("summary", sa.Text(), server_default="", nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_execution_id"], ["workflow_executions.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner_id", "workflow_execution_id", name="uq_execution_context_owner_execution"),
    )
    op.create_index("ix_execution_contexts_owner_workflow", "execution_contexts", ["owner_id", "workflow_id"])
    op.create_index("ix_execution_contexts_expires", "execution_contexts", ["expires_at"])

    op.create_table(
        "step_contexts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("workflow_execution_id", sa.Uuid(), nullable=False),
        sa.Column("step_key", sa.String(length=120), nullable=False),
        sa.Column("input_data", sa.JSON()),
        sa.Column("output_data", sa.JSON()),
        sa.Column("summary", sa.Text(), server_default="", nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_execution_id"], ["workflow_executions.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner_id", "workflow_execution_id", "step_key", name="uq_step_context_owner_execution_step"),
    )
    op.create_index("ix_step_contexts_owner_execution", "step_contexts", ["owner_id", "workflow_execution_id"])
    op.create_index("ix_step_contexts_expires", "step_contexts", ["expires_at"])

    op.create_table(
        "agent_conversation_contexts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("workflow_id", sa.Uuid()),
        sa.Column("workflow_execution_id", sa.Uuid()),
        sa.Column("trace_id", sa.String(length=120), nullable=False),
        sa.Column("messages", sa.JSON(), server_default="[]", nullable=False),
        sa.Column("summary", sa.Text(), server_default="", nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_execution_id"], ["workflow_executions.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner_id", "trace_id", name="uq_agent_context_owner_trace"),
    )
    op.create_index("ix_agent_contexts_owner_workflow", "agent_conversation_contexts", ["owner_id", "workflow_id"])
    op.create_index("ix_agent_contexts_expires", "agent_conversation_contexts", ["expires_at"])

    op.create_table(
        "user_context_preferences",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("memory_enabled", sa.Boolean(), server_default=sa.text("1"), nullable=False),
        sa.Column("retention_hours", sa.Integer(), server_default="168", nullable=False),
        sa.Column("max_context_entries", sa.Integer(), server_default="20", nullable=False),
        sa.Column("max_context_chars", sa.Integer(), server_default="32000", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner_id", name="uq_user_context_preferences_owner"),
    )


def downgrade() -> None:
    op.drop_table("user_context_preferences")
    op.drop_index("ix_agent_contexts_expires", table_name="agent_conversation_contexts")
    op.drop_index("ix_agent_contexts_owner_workflow", table_name="agent_conversation_contexts")
    op.drop_table("agent_conversation_contexts")
    op.drop_index("ix_step_contexts_expires", table_name="step_contexts")
    op.drop_index("ix_step_contexts_owner_execution", table_name="step_contexts")
    op.drop_table("step_contexts")
    op.drop_index("ix_execution_contexts_expires", table_name="execution_contexts")
    op.drop_index("ix_execution_contexts_owner_workflow", table_name="execution_contexts")
    op.drop_table("execution_contexts")
    op.drop_index("ix_workflow_contexts_expires", table_name="workflow_contexts")
    op.drop_index("ix_workflow_contexts_owner", table_name="workflow_contexts")
    op.drop_table("workflow_contexts")
