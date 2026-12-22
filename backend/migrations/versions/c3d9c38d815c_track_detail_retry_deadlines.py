"""track detail retry deadlines

Revision ID: c3d9c38d815c
Revises: 225b37989cb1
Create Date: 2026-12-22 13:57:20.450217

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c3d9c38d815c'
down_revision: Union[str, Sequence[str], None] = '225b37989cb1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('source_records', sa.Column('first_failed_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('source_records', sa.Column('next_attempt_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('source_records', 'next_attempt_at')
    op.drop_column('source_records', 'first_failed_at')
