"""event based alerts

Revision ID: ba0534420293
Revises: d16460ae2209
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "ba0534420293"
down_revision: str | Sequence[str] | None = "d16460ae2209"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "alert_notifications",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("stage", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("severity", sa.String(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("message", sa.String(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_alert_notifications")),
    )
    op.create_table(
        "alert_notification_events",
        sa.Column("notification_id", sa.Uuid(), nullable=False),
        sa.Column("alert_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["alert_id"], ["alerts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["notification_id"], ["alert_notifications.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint(
            "notification_id", "alert_id", name=op.f("pk_alert_notification_events")
        ),
    )
    op.create_index(
        op.f("ix_alert_notification_events_alert_id"), "alert_notification_events", ["alert_id"]
    )

    op.add_column(
        "alert_recipients",
        sa.Column("min_severity", sa.String(), server_default="normal", nullable=False),
    )
    op.add_column(
        "alert_recipients",
        sa.Column("notify_resolved", sa.Boolean(), server_default=sa.text("true"), nullable=False),
    )
    op.add_column("alerts", sa.Column("flow_id", sa.Uuid(), nullable=True))
    for name, typ, default in (
        ("severity", sa.String(), "normal"),
        ("status", sa.String(), "resolved"),
        ("merge_key", sa.String(), None),
        ("occurrence_count", sa.Integer(), "1"),
        ("last_occurred_at", sa.DateTime(timezone=True), None),
        ("resolved_at", sa.DateTime(timezone=True), None),
        ("last_notified_at", sa.DateTime(timezone=True), None),
        ("pending_stage", sa.String(), None),
        ("pending_since", sa.DateTime(timezone=True), None),
    ):
        op.add_column(
            "alerts",
            sa.Column(
                name,
                typ,
                nullable=True,
                server_default=(
                    sa.text(f"'{default}'")
                    if default in ("normal", "resolved")
                    else sa.text(default)
                    if default
                    else None
                ),
            ),
        )
    op.add_column("alert_deliveries", sa.Column("notification_id", sa.Uuid(), nullable=True))

    bind = op.get_bind()
    rows = (
        bind.execute(sa.text("SELECT id, kind, title, message, created_at FROM alerts"))
        .mappings()
        .all()
    )
    for row in rows:
        notification_id = bind.execute(
            sa.text(
                "INSERT INTO alert_notifications (id, stage, kind, severity, title, message, created_at) "
                "VALUES (gen_random_uuid(), 'opened', :kind, :severity, :title, :message, :created_at) RETURNING id"
            ),
            {
                **row,
                "severity": (
                    "critical"
                    if row["kind"] == "action_required"
                    else "info"
                    if row["kind"] == "image_degraded"
                    else "normal"
                ),
            },
        ).scalar_one()
        bind.execute(
            sa.text(
                "INSERT INTO alert_notification_events (notification_id, alert_id) VALUES (:notification_id, :alert_id)"
            ),
            {"notification_id": notification_id, "alert_id": row["id"]},
        )
        bind.execute(
            sa.text(
                "UPDATE alert_deliveries SET notification_id = :notification_id WHERE alert_id = :alert_id"
            ),
            {"notification_id": notification_id, "alert_id": row["id"]},
        )
        bind.execute(
            sa.text(
                "UPDATE alerts SET severity = CASE "
                "WHEN kind = 'action_required' THEN 'critical' "
                "WHEN kind = 'image_degraded' THEN 'info' ELSE 'normal' END, "
                "status = 'resolved', merge_key = 'legacy:' || id::text, occurrence_count = 1, "
                "last_occurred_at = created_at, resolved_at = created_at, pending_stage = NULL, pending_since = NULL "
                "WHERE id = :alert_id"
            ),
            {"alert_id": row["id"]},
        )

    op.alter_column("alerts", "severity", nullable=False, server_default="normal")
    op.alter_column("alerts", "status", nullable=False, server_default="open")
    op.alter_column("alerts", "merge_key", nullable=False)
    op.alter_column("alerts", "occurrence_count", nullable=False, server_default="1")
    op.alter_column("alerts", "last_occurred_at", nullable=False, server_default=sa.text("now()"))
    op.alter_column("alert_deliveries", "notification_id", nullable=False)
    op.drop_constraint(
        op.f("uq_alert_deliveries_alert_id_recipient_instance_id"),
        "alert_deliveries",
        type_="unique",
    )
    op.create_unique_constraint(
        op.f("uq_alert_deliveries_notification_id_recipient_instance_id"),
        "alert_deliveries",
        ["notification_id", "recipient_instance_id"],
    )
    op.drop_constraint(
        op.f("fk_alert_deliveries_alert_id_alerts"), "alert_deliveries", type_="foreignkey"
    )
    op.create_foreign_key(
        op.f("fk_alert_deliveries_notification_id_alert_notifications"),
        "alert_deliveries",
        "alert_notifications",
        ["notification_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.drop_column("alert_deliveries", "alert_id")
    op.create_foreign_key(
        op.f("fk_alerts_flow_id_flows"), "alerts", "flows", ["flow_id"], ["id"], ondelete="SET NULL"
    )
    op.create_index(
        "uq_alerts_open_merge_key",
        "alerts",
        ["merge_key"],
        unique=True,
        postgresql_where=sa.text("status = 'open'"),
    )


def downgrade() -> None:
    bind = op.get_bind()
    unrepresentable = bind.execute(
        sa.text(
            "SELECT 1 FROM alert_notification_events GROUP BY notification_id "
            "HAVING count(*) > 1 UNION ALL "
            "SELECT 1 FROM alert_notification_events GROUP BY alert_id "
            "HAVING count(*) > 1 LIMIT 1"
        )
    ).first()
    if unrepresentable:
        raise RuntimeError("Cannot downgrade notification history to one notification per alert")
    op.drop_index("uq_alerts_open_merge_key", table_name="alerts")
    op.drop_constraint(op.f("fk_alerts_flow_id_flows"), "alerts", type_="foreignkey")
    op.add_column("alert_deliveries", sa.Column("alert_id", sa.Uuid(), nullable=True))
    bind.execute(
        sa.text(
            "UPDATE alert_deliveries d SET alert_id = e.alert_id FROM alert_notification_events e "
            "WHERE d.notification_id = e.notification_id"
        )
    )
    op.alter_column("alert_deliveries", "alert_id", nullable=False)
    op.drop_constraint(
        op.f("fk_alert_deliveries_notification_id_alert_notifications"),
        "alert_deliveries",
        type_="foreignkey",
    )
    op.create_foreign_key(
        op.f("fk_alert_deliveries_alert_id_alerts"),
        "alert_deliveries",
        "alerts",
        ["alert_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.drop_constraint(
        op.f("uq_alert_deliveries_notification_id_recipient_instance_id"),
        "alert_deliveries",
        type_="unique",
    )
    op.create_unique_constraint(
        op.f("uq_alert_deliveries_alert_id_recipient_instance_id"),
        "alert_deliveries",
        ["alert_id", "recipient_instance_id"],
    )
    op.drop_column("alert_deliveries", "notification_id")
    for name in (
        "pending_since",
        "pending_stage",
        "last_notified_at",
        "resolved_at",
        "last_occurred_at",
        "occurrence_count",
        "merge_key",
        "status",
        "severity",
        "flow_id",
    ):
        op.drop_column("alerts", name)
    op.drop_column("alert_recipients", "notify_resolved")
    op.drop_column("alert_recipients", "min_severity")
    op.drop_index(
        op.f("ix_alert_notification_events_alert_id"), table_name="alert_notification_events"
    )
    op.drop_table("alert_notification_events")
    op.drop_table("alert_notifications")
