from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a8d6e1c9b420"
down_revision: Union[str, None] = "e5b3c9a1d482"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "approval_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("workflow_id", sa.Uuid(), nullable=False),
        sa.Column("workflow_execution_id", sa.Uuid(), nullable=False),
        sa.Column("step_key", sa.String(length=120), nullable=False),
        sa.Column("action_type", sa.String(length=120), nullable=False),
        sa.Column("risk_classification", sa.String(length=20), nullable=False),
        sa.Column("status", sa.String(length=20), server_default="pending", nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("details", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resolved_by_id", sa.Uuid(), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'rejected', 'expired', 'cancelled')",
            name="ck_approval_requests_status",
        ),
        sa.CheckConstraint(
            "risk_classification IN ('read-only', 'low', 'moderate', 'high', 'restricted')",
            name="ck_approval_requests_risk",
        ),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_execution_id"], ["workflow_executions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["resolved_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "workflow_execution_id",
            "step_key",
            "status",
            name="uq_approval_requests_execution_step_status",
        ),
    )
    op.create_index(
        "ix_approval_requests_owner_status",
        "approval_requests",
        ["owner_id", "status"],
    )
    op.create_index(
        "ix_approval_requests_execution",
        "approval_requests",
        ["workflow_execution_id"],
    )
    op.create_index(
        "ix_approval_requests_expires",
        "approval_requests",
        ["expires_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_approval_requests_expires", table_name="approval_requests")
    op.drop_index("ix_approval_requests_execution", table_name="approval_requests")
    op.drop_index("ix_approval_requests_owner_status", table_name="approval_requests")
    op.drop_table("approval_requests")
