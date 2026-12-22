"""index paginated management lists

Revision ID: 25b454d77661
Revises: ba0534420293
Create Date: 2026-12-22 12:11:55.207975

"""

from collections.abc import Sequence

from alembic import op


revision: str = "25b454d77661"
down_revision: str | Sequence[str] | None = "ba0534420293"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(op.f("ix_flow_runs_created_at_id"), "flow_runs", ["created_at", "id"])
    op.create_index(op.f("ix_flow_items_created_at_id"), "flow_items", ["created_at", "id"])
    op.create_index(op.f("ix_files_created_at_id"), "files", ["created_at", "id"])


def downgrade() -> None:
    op.drop_index(op.f("ix_files_created_at_id"), table_name="files")
    op.drop_index(op.f("ix_flow_items_created_at_id"), table_name="flow_items")
    op.drop_index(op.f("ix_flow_runs_created_at_id"), table_name="flow_runs")
