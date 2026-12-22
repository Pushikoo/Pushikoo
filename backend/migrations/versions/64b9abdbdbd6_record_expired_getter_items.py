"""record expired getter items

Revision ID: 64b9abdbdbd6
Revises: 9a6d830d41ce
Create Date: 2026-12-23 08:22:55.186994

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '64b9abdbdbd6'
down_revision: Union[str, Sequence[str], None] = '9a6d830d41ce'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('node_executions', sa.Column('items_expired', sa.Integer(), server_default='0', nullable=False))
    op.add_column('node_executions', sa.Column('article_max_days', sa.Integer(), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('node_executions', 'article_max_days')
    op.drop_column('node_executions', 'items_expired')
