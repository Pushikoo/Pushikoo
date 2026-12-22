"""alert after consecutive getter failures

Revision ID: 246fb2935b1c
Revises: c3d9c38d815c
Create Date: 2026-12-22 15:56:54.469332

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '246fb2935b1c'
down_revision: Union[str, Sequence[str], None] = 'c3d9c38d815c'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


POLICY = "article_max_days >= 0 AND getter_fetch_retries >= 0 AND {} AND flow_timeout_seconds > 0 AND warning_retry_max_hours > 0"
NAME = "ck_system_settings_policy"


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('instances', sa.Column('failed_rounds', sa.Integer(), server_default='0', nullable=False))
    op.drop_constraint(op.f(NAME), 'system_settings', type_='check')
    op.alter_column('system_settings', 'getter_list_retry_delays', new_column_name='getter_failure_alert_after')
    # Counts start at one; a value that only made sense as a delay falls back to the default.
    op.execute(
        "UPDATE system_settings SET getter_failure_alert_after = DEFAULT "
        "WHERE cardinality(getter_failure_alert_after) = 0 OR 1 > ANY(getter_failure_alert_after)"
    )
    op.create_check_constraint(
        op.f(NAME),
        'system_settings',
        POLICY.format("cardinality(getter_failure_alert_after) > 0 AND 1 <= ALL(getter_failure_alert_after)"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(op.f(NAME), 'system_settings', type_='check')
    op.alter_column('system_settings', 'getter_failure_alert_after', new_column_name='getter_list_retry_delays')
    op.create_check_constraint(op.f(NAME), 'system_settings', POLICY.format("0 <= ALL(getter_list_retry_delays)"))
    op.drop_column('instances', 'failed_rounds')
