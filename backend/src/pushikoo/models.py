"""PostgreSQL schema. Historical execution identifiers intentionally outlive live instances."""

from datetime import datetime
from typing import Annotated, Literal, get_args
from uuid import UUID, uuid4

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from .states import (
    AlertKind,
    AlertSeverity,
    AlertStatus,
    DeliveryStatus,
    FileStatus,
    ImageMode,
    ItemStatus,
    NodeStatus,
    NotificationStage,
    PluginStatus,
    PushStatus,
    Role,
    RunKind,
    RunStatus,
    SnapshotStatus,
)


class Base(DeclarativeBase):
    metadata = sa.MetaData(
        naming_convention={
            "pk": "pk_%(table_name)s",
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
            "uq": "uq_%(table_name)s_%(column_0_N_name)s",
            "ix": "ix_%(table_name)s_%(column_0_N_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
        }
    )
    type_annotation_map = {datetime: sa.DateTime(timezone=True)}


Key = Annotated[UUID, mapped_column(primary_key=True, default=uuid4)]
Created = Annotated[datetime, mapped_column(server_default=sa.func.now())]
Updated = Annotated[datetime, mapped_column(server_default=sa.func.now(), onupdate=sa.func.now())]
Object = Annotated[dict, mapped_column(JSONB, server_default=sa.text("'{}'::jsonb"))]
Strings = Annotated[
    list[str], mapped_column(ARRAY(sa.Text), server_default=sa.text("'{}'::text[]"))
]


def choice(values, name):
    """Use named CHECKs, not shared Postgres enum types, for reversible migrations."""
    return sa.Enum(
        *get_args(values),
        name=name,
        native_enum=False,
        create_constraint=True,
        validate_strings=True,
    )


class ConfigFields:
    # Full unredacted document, plus paths captured at last write to survive schema changes.
    config: Mapped[Object]
    config_version: Mapped[int] = mapped_column(server_default="1")
    migration_pending: Mapped[bool] = mapped_column(server_default=sa.false())
    secret_paths: Mapped[Strings]
    config_errors: Mapped[Strings]
    needs_config_fix: Mapped[bool] = mapped_column(server_default=sa.false())


class Plugin(ConfigFields, Base):
    __tablename__ = "plugins"
    name: Mapped[str] = mapped_column(primary_key=True)
    version: Mapped[str | None]
    role: Mapped[Role] = mapped_column(choice(Role, "role"))
    protocol_version: Mapped[str | None]
    manifest: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    url: Mapped[str | None]
    nonce: Mapped[str | None]
    status: Mapped[PluginStatus] = mapped_column(
        choice(PluginStatus, "status"), server_default="unknown"
    )
    session_token_hash: Mapped[str | None]
    host_boot_id: Mapped[str | None]
    registered_at: Mapped[datetime | None]
    last_heartbeat_at: Mapped[datetime | None]
    duplicate_instance: Mapped[bool] = mapped_column(server_default=sa.false())
    in_flight_calls: Mapped[list[dict]] = mapped_column(
        JSONB, server_default=sa.text("'[]'::jsonb")
    )


class Instance(ConfigFields, Base):
    __tablename__ = "instances"
    __table_args__ = (sa.UniqueConstraint("plugin_name", "identifier"),)
    id: Mapped[Key]
    plugin_name: Mapped[str] = mapped_column(sa.ForeignKey("plugins.name", ondelete="CASCADE"))
    identifier: Mapped[str]
    failed_rounds: Mapped[int] = mapped_column(server_default="0")
    failing_since: Mapped[datetime | None]
    created_at: Mapped[Created]
    updated_at: Mapped[Updated]


class SystemSettings(Base):
    __tablename__ = "system_settings"
    __table_args__ = (
        sa.CheckConstraint("id = 1", name="singleton"),
        sa.CheckConstraint(
            "article_max_days >= 0 AND getter_fetch_retries >= 0 AND flow_timeout_seconds > 0 AND warning_retry_max_hours > 0",
            name="policy",
        ),
    )
    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False, server_default="1")
    http_proxy: Mapped[str] = mapped_column(server_default="")
    https_proxy: Mapped[str] = mapped_column(server_default="")
    no_proxy: Mapped[str] = mapped_column(server_default="")
    public_base_url: Mapped[str] = mapped_column(server_default="")
    timezone: Mapped[str] = mapped_column(server_default="Asia/Shanghai")
    article_max_days: Mapped[int] = mapped_column(server_default="180")
    getter_fetch_retries: Mapped[int] = mapped_column(server_default="3")
    push_dry_run: Mapped[bool] = mapped_column(server_default=sa.false())
    run_on_startup: Mapped[bool] = mapped_column(server_default=sa.false())
    flow_timeout_seconds: Mapped[int] = mapped_column(server_default="600")
    warning_retry_max_hours: Mapped[int] = mapped_column(server_default="24")
    updated_at: Mapped[Updated]


class Flow(Base):
    __tablename__ = "flows"
    id: Mapped[Key]
    name: Mapped[str]
    image_mode: Mapped[ImageMode] = mapped_column(
        choice(ImageMode, "image_mode"), server_default="degrade"
    )
    created_at: Mapped[Created]
    updated_at: Mapped[Updated]


class FlowNode(Base):
    __tablename__ = "flow_nodes"
    __table_args__ = (sa.CheckConstraint("node_index >= 0", name="position"),)
    flow_id: Mapped[UUID] = mapped_column(
        sa.ForeignKey("flows.id", ondelete="CASCADE"), primary_key=True
    )
    node_index: Mapped[int] = mapped_column(primary_key=True)
    instance_id: Mapped[UUID] = mapped_column(
        sa.ForeignKey("instances.id", ondelete="RESTRICT"), index=True
    )


class Cron(Base):
    __tablename__ = "crons"
    __table_args__ = (
        sa.UniqueConstraint("flow_id", "expression"),
        sa.CheckConstraint(
            r"cardinality(regexp_split_to_array(btrim(expression), '\s+')) BETWEEN 5 AND 7",
            name="field_count",
        ),
    )
    id: Mapped[Key]
    flow_id: Mapped[UUID] = mapped_column(sa.ForeignKey("flows.id", ondelete="CASCADE"))
    expression: Mapped[str]
    enabled: Mapped[bool] = mapped_column(server_default=sa.true())
    last_run_at: Mapped[datetime | None]
    created_at: Mapped[Created]


class GetterState(Base):
    __tablename__ = "getter_states"
    flow_id: Mapped[UUID] = mapped_column(
        sa.ForeignKey("flows.id", ondelete="CASCADE"), primary_key=True
    )
    getter_instance_id: Mapped[UUID] = mapped_column(
        sa.ForeignKey("instances.id", ondelete="CASCADE"), primary_key=True
    )
    baseline_at: Mapped[datetime | None]
    updated_at: Mapped[Updated]


class SourceRecord(Base):
    __tablename__ = "source_records"
    __table_args__ = (
        sa.ForeignKeyConstraint(
            ["flow_id", "getter_instance_id"],
            ["getter_states.flow_id", "getter_states.getter_instance_id"],
            ondelete="CASCADE",
        ),
        sa.CheckConstraint("failures >= 0", name="failure_count"),
    )
    flow_id: Mapped[UUID] = mapped_column(primary_key=True)
    getter_instance_id: Mapped[UUID] = mapped_column(primary_key=True)
    source_id: Mapped[str] = mapped_column(primary_key=True)
    read_at: Mapped[datetime | None]
    reason: Mapped[str | None]
    failures: Mapped[int] = mapped_column(server_default="0")
    first_failed_at: Mapped[datetime | None]
    next_attempt_at: Mapped[datetime | None]
    last_error: Mapped[str | None]
    updated_at: Mapped[Updated]


class Message(Base):
    __tablename__ = "messages"
    __table_args__ = (
        sa.CheckConstraint(
            "array_position(covers, source_id) IS NOT NULL", name="includes_primary"
        ),
        sa.Index(None, "getter_instance_id", "source_id"),
        sa.Index(None, "ts", "id"),
    )
    id: Mapped[Key]
    source_id: Mapped[str]
    covers: Mapped[list[str]] = mapped_column(ARRAY(sa.Text))
    getter_plugin: Mapped[str]
    getter_instance_id: Mapped[UUID]
    getter_instance_label: Mapped[str]
    ts: Mapped[datetime]
    title: Mapped[str | None]
    author: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    urls: Mapped[Strings]
    body: Mapped[str]
    details: Mapped[Strings]
    extra: Mapped[Object]
    created_at: Mapped[Created]


class FlowRun(Base):
    __tablename__ = "flow_runs"
    __table_args__ = (
        sa.Index(None, "flow_id", "created_at"),
        sa.Index(None, "created_at", "id"),
    )
    id: Mapped[Key]
    flow_id: Mapped[UUID | None] = mapped_column(sa.ForeignKey("flows.id", ondelete="SET NULL"))
    flow_name: Mapped[str]
    kind: Mapped[RunKind] = mapped_column(choice(RunKind, "kind"))
    status: Mapped[RunStatus] = mapped_column(choice(RunStatus, "status"), index=True)
    parent_run_id: Mapped[UUID | None] = mapped_column(
        sa.ForeignKey("flow_runs.id", ondelete="SET NULL")
    )
    is_baseline: Mapped[bool] = mapped_column(server_default=sa.false())
    push_dry_run: Mapped[bool] = mapped_column(server_default=sa.false())
    # Frozen plan (role, instance id and label, no config), not the mutable flow.
    nodes: Mapped[list[dict]] = mapped_column(JSONB)
    image_mode: Mapped[ImageMode] = mapped_column(
        choice(ImageMode, "image_mode"), server_default="degrade"
    )
    cursor: Mapped[int] = mapped_column(server_default="0")
    started_at: Mapped[datetime | None]
    finished_at: Mapped[datetime | None]
    created_at: Mapped[Created]


class NodeIdentity:
    node_index: Mapped[int]
    instance_id: Mapped[UUID]
    instance_label: Mapped[str]
    role: Mapped[Role] = mapped_column(choice(Role, "role"))


class NodeExecution(NodeIdentity, Base):
    __tablename__ = "node_executions"
    __table_args__ = (sa.UniqueConstraint("run_id", "node_index", "attempt"),)
    id: Mapped[Key]
    run_id: Mapped[UUID] = mapped_column(sa.ForeignKey("flow_runs.id", ondelete="CASCADE"))
    attempt: Mapped[int] = mapped_column(server_default="1")
    status: Mapped[NodeStatus] = mapped_column(choice(NodeStatus, "status"))
    started_at: Mapped[Created]
    finished_at: Mapped[datetime | None]
    duration_ms: Mapped[int | None] = mapped_column(sa.BigInteger)
    items_in: Mapped[int] = mapped_column(server_default="0")
    items_out: Mapped[int] = mapped_column(server_default="0")
    # Getter only: messages skipped as older than article_max_days at that time.
    items_expired: Mapped[int] = mapped_column(server_default="0")
    article_max_days: Mapped[int | None]
    message: Mapped[str | None]
    error_message: Mapped[str | None]
    retryable: Mapped[bool] = mapped_column(server_default=sa.false())


class FlowItem(Base):
    __tablename__ = "flow_items"
    __table_args__ = (
        sa.Index(None, "run_id", "status", "cursor"),
        sa.Index(None, "created_at", "id"),
    )
    id: Mapped[Key]
    run_id: Mapped[UUID] = mapped_column(sa.ForeignKey("flow_runs.id", ondelete="CASCADE"))
    message_id: Mapped[UUID | None] = mapped_column(
        sa.ForeignKey("messages.id", ondelete="SET NULL"), index=True
    )
    push_dry_run: Mapped[bool] = mapped_column(server_default=sa.false())
    payload: Mapped[dict] = mapped_column(JSONB)
    cursor: Mapped[int] = mapped_column(server_default="0")
    status: Mapped[ItemStatus] = mapped_column(
        choice(ItemStatus, "status"), server_default="pending"
    )
    last_error: Mapped[str | None]
    error_code: Mapped[str | None]
    retryable: Mapped[bool] = mapped_column(server_default=sa.false())
    auto_retries: Mapped[int] = mapped_column(server_default="0")
    auto_retry_at: Mapped[datetime | None]
    # Creation time of the item an automatic retry chain started from.
    auto_retry_since: Mapped[datetime | None]
    retried_by_run_id: Mapped[UUID | None] = mapped_column(
        sa.ForeignKey("flow_runs.id", ondelete="SET NULL")
    )
    created_at: Mapped[Created]
    updated_at: Mapped[Updated]


class NodeSnapshot(NodeIdentity, Base):
    __tablename__ = "node_snapshots"
    __table_args__ = (sa.UniqueConstraint("item_id", "node_index", "attempt"),)
    id: Mapped[Key]
    item_id: Mapped[UUID] = mapped_column(sa.ForeignKey("flow_items.id", ondelete="CASCADE"))
    attempt: Mapped[int] = mapped_column(server_default="1")
    call_id: Mapped[str | None] = mapped_column(index=True)
    status: Mapped[SnapshotStatus] = mapped_column(choice(SnapshotStatus, "status"))
    payload: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    recorded_at: Mapped[Created]
    duration_ms: Mapped[int] = mapped_column(sa.BigInteger)
    reason: Mapped[str | None]
    error: Mapped[str | None]


class PushDelivery(Base):
    __tablename__ = "push_deliveries"
    __table_args__ = (
        sa.UniqueConstraint("item_id", "node_index"),
        sa.CheckConstraint(
            "status <> 'dry_run' OR (attempts = 0 AND call_id IS NULL AND payload IS NOT NULL)",
            name="dry_run_no_call",
        ),
    )
    id: Mapped[Key]
    item_id: Mapped[UUID] = mapped_column(sa.ForeignKey("flow_items.id", ondelete="CASCADE"))
    node_index: Mapped[int]
    instance_id: Mapped[UUID]
    instance_label: Mapped[str]
    payload: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    dry_run: Mapped[bool] = mapped_column(server_default=sa.false())
    status: Mapped[PushStatus] = mapped_column(
        choice(PushStatus, "status"), server_default="pending", index=True
    )
    call_id: Mapped[str | None]
    attempts: Mapped[int] = mapped_column(server_default="0")
    retryable: Mapped[bool] = mapped_column(server_default=sa.false())
    last_error: Mapped[str | None]
    error_code: Mapped[str | None]
    started_at: Mapped[datetime | None]
    finished_at: Mapped[datetime | None]
    updated_at: Mapped[Updated]


class FileBlob(Base):
    __tablename__ = "file_blobs"
    __table_args__ = (
        sa.CheckConstraint("sha256 ~ '^[0-9a-f]{64}$'", name="digest"),
        sa.CheckConstraint(
            "size >= 0 AND (width IS NULL OR width > 0) AND (height IS NULL OR height > 0)",
            name="dimensions",
        ),
    )
    sha256: Mapped[str] = mapped_column(sa.String(64), primary_key=True)
    size: Mapped[int] = mapped_column(sa.BigInteger)
    mime: Mapped[str]
    width: Mapped[int | None]
    height: Mapped[int | None]
    storage_path: Mapped[str] = mapped_column(unique=True)
    created_at: Mapped[Created]


class File(Base):
    __tablename__ = "files"
    __table_args__ = (
        sa.Index(None, "status", "created_at"),
        sa.Index(None, "created_at", "id"),
    )
    id: Mapped[Key]
    blob_sha256: Mapped[str] = mapped_column(
        sa.ForeignKey("file_blobs.sha256", ondelete="RESTRICT"), index=True
    )
    filename: Mapped[str]
    call_id: Mapped[str | None] = mapped_column(index=True)
    status: Mapped[FileStatus] = mapped_column(
        choice(FileStatus, "status"), server_default="pending"
    )
    unreferenced_at: Mapped[datetime | None]
    created_at: Mapped[Created]


class FileRef(Base):
    __tablename__ = "file_refs"
    __table_args__ = (
        sa.CheckConstraint("num_nonnulls(message_id, item_id) = 1", name="one_owner"),
        sa.UniqueConstraint("file_id", "message_id"),
        sa.UniqueConstraint("file_id", "item_id"),
    )
    id: Mapped[Key]
    file_id: Mapped[UUID] = mapped_column(sa.ForeignKey("files.id", ondelete="RESTRICT"))
    message_id: Mapped[UUID | None] = mapped_column(
        sa.ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    item_id: Mapped[UUID | None] = mapped_column(
        sa.ForeignKey("flow_items.id", ondelete="CASCADE"), index=True
    )


class AlertRecipient(Base):
    __tablename__ = "alert_recipients"
    instance_id: Mapped[UUID] = mapped_column(
        sa.ForeignKey("instances.id", ondelete="CASCADE"), primary_key=True
    )
    min_severity: Mapped[Literal["normal", "critical"]] = mapped_column(
        choice(Literal["normal", "critical"], "alert_recipient_severity"),
        server_default="normal",
    )
    notify_resolved: Mapped[bool] = mapped_column(server_default=sa.true())
    added_at: Mapped[Created]


class Alert(Base):
    __tablename__ = "alerts"
    __table_args__ = (
        sa.Index(
            "uq_alerts_open_merge_key",
            "merge_key",
            unique=True,
            postgresql_where=sa.text("status = 'open'"),
        ),
    )
    id: Mapped[Key]
    kind: Mapped[AlertKind] = mapped_column(choice(AlertKind, "kind"))
    title: Mapped[str]
    message: Mapped[str]
    plugin_name: Mapped[str | None]
    instance_id: Mapped[UUID | None]
    flow_id: Mapped[UUID | None] = mapped_column(sa.ForeignKey("flows.id", ondelete="SET NULL"))
    action_url: Mapped[str | None]
    severity: Mapped[AlertSeverity] = mapped_column(
        choice(AlertSeverity, "alert_severity"), server_default="normal"
    )
    status: Mapped[AlertStatus] = mapped_column(
        choice(AlertStatus, "alert_status"), server_default="open"
    )
    merge_key: Mapped[str]
    occurrence_count: Mapped[int] = mapped_column(server_default="1")
    last_occurred_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())
    resolved_at: Mapped[datetime | None]
    last_notified_at: Mapped[datetime | None]
    pending_stage: Mapped[NotificationStage | None] = mapped_column(
        choice(NotificationStage, "notification_stage")
    )
    pending_since: Mapped[datetime | None]
    created_at: Mapped[Created] = mapped_column(index=True)


class AlertNotification(Base):
    __tablename__ = "alert_notifications"
    id: Mapped[Key]
    stage: Mapped[NotificationStage] = mapped_column(
        choice(NotificationStage, "notification_stage")
    )
    kind: Mapped[AlertKind] = mapped_column(choice(AlertKind, "kind"))
    severity: Mapped[AlertSeverity] = mapped_column(choice(AlertSeverity, "alert_severity"))
    title: Mapped[str]
    message: Mapped[str]
    created_at: Mapped[Created]


class AlertNotificationEvent(Base):
    __tablename__ = "alert_notification_events"
    notification_id: Mapped[UUID] = mapped_column(
        sa.ForeignKey("alert_notifications.id", ondelete="CASCADE"), primary_key=True
    )
    alert_id: Mapped[UUID] = mapped_column(
        sa.ForeignKey("alerts.id", ondelete="CASCADE"), primary_key=True, index=True
    )


class AlertDelivery(Base):
    __tablename__ = "alert_deliveries"
    __table_args__ = (
        sa.UniqueConstraint("notification_id", "recipient_instance_id"),
        sa.Index(None, "status", "next_retry_at", "lease_until"),
        sa.CheckConstraint("attempts >= 0", name="attempts"),
    )
    id: Mapped[Key]
    notification_id: Mapped[UUID] = mapped_column(
        sa.ForeignKey("alert_notifications.id", ondelete="CASCADE")
    )
    recipient_instance_id: Mapped[UUID]
    recipient_label: Mapped[str]
    status: Mapped[DeliveryStatus] = mapped_column(
        choice(DeliveryStatus, "status"), server_default="pending"
    )
    attempts: Mapped[int] = mapped_column(server_default="0")
    next_retry_at: Mapped[datetime | None] = mapped_column(server_default=sa.func.now())
    lease_until: Mapped[datetime | None]
    lease_id: Mapped[UUID | None]
    sent_at: Mapped[datetime | None]
    last_error: Mapped[str | None]
    dry_run: Mapped[bool] = mapped_column(server_default=sa.false())
    created_at: Mapped[Created]
    updated_at: Mapped[Updated]
