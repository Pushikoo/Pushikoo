"""alert when polls fail for an hour

Revision ID: 9a6d830d41ce
Revises: 246fb2935b1c
Create Date: 2026-12-22 16:22:28.919651

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '9a6d830d41ce'
down_revision: Union[str, Sequence[str], None] = '246fb2935b1c'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


POLICY = "article_max_days >= 0 AND getter_fetch_retries >= 0 AND {}flow_timeout_seconds > 0 AND warning_retry_max_hours > 0"
NAME = "ck_system_settings_policy"


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('instances', sa.Column('failing_since', sa.DateTime(timezone=True), nullable=True))
    op.drop_constraint(op.f(NAME), 'system_settings', type_='check')
    op.drop_column('system_settings', 'getter_failure_alert_after')
    op.create_check_constraint(op.f(NAME), 'system_settings', POLICY.format(""))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(op.f(NAME), 'system_settings', type_='check')
    op.add_column(
        'system_settings',
        sa.Column(
            'getter_failure_alert_after',
            sa.ARRAY(sa.Integer()),
            server_default=sa.text('ARRAY[5,10,50]'),
            nullable=False,
        ),
    )
    op.create_check_constraint(
        op.f(NAME),
        'system_settings',
        POLICY.format("cardinality(getter_failure_alert_after) > 0 AND 1 <= ALL(getter_failure_alert_after) AND "),
    )
    op.drop_column('instances', 'failing_since')
