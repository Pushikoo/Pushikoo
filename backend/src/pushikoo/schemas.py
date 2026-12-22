from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, HttpUrl, StrictInt

from .states import (
    AlertKind,
    AlertSeverity,
    AlertStatus,
    DeliveryStatus,
    ItemStatus,
    NodeStatus,
    NotificationStage,
    PushStatus,
    RunStatus,
    SnapshotStatus,
)
from .version import ProtocolVersion


class APIModel(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="ignore")


class Page[PageItem](APIModel):
    items: list[PageItem]
    total: int


class ErrorOut(APIModel):
    code: str
    message: str
    retryable: bool = False
    action_url: HttpUrl | None = None


class SecretAwareConfig(APIModel):
    config_version: int
    migration_pending: bool
    data: dict[str, Any]
    set_secret_paths: list[str] = Field(default_factory=list)
    schema_errors: list[str] = Field(default_factory=list)


class PluginManifest(APIModel):
    config_version: StrictInt = Field(ge=1)
    name: str = Field(min_length=1)
    version: str = Field(min_length=1)
    role: Literal["getter", "processer", "pusher"]
    config_schema: dict[str, Any]
    instance_config_schema: dict[str, Any]
    ui: bool = Field(strict=True)
    default_timeout_seconds: float = Field(gt=0, allow_inf_nan=False)


class HeartbeatCall(APIModel):
    call_id: str = Field(min_length=1)
    instance_id: str = Field(min_length=1)
    operation: str
    deadline: AwareDatetime


class InFlightCall(HeartbeatCall):
    instance_identifier: str
    started_at: datetime


class PluginInfo(APIModel):
    name: str
    registered: bool
    version: str | None
    protocol_version: ProtocolVersion | None
    host_protocol_version: ProtocolVersion
    config_version: int
    manifest_config_version: int | None
    migration_pending: bool
    role: Literal["getter", "processer", "pusher"]
    status: Literal["online", "offline", "unknown", "incompatible"]
    url: str | None
    nonce: str | None
    has_ui: bool
    ui_url: str | None
    default_timeout_seconds: float | None
    last_heartbeat_at: datetime | None
    in_flight_calls: list[InFlightCall] = Field(default_factory=list)
    duplicate_instance: bool
    instance_count: int
    config_schema: dict[str, Any] | None
    instance_config_schema: dict[str, Any] | None
    registered_at: datetime | None
    needs_config_fix: bool
    config_errors: list[str]


class PluginConfigInput(BaseModel):
    model_config = ConfigDict(extra="allow")


class InstanceOut(APIModel):
    config_version: int
    migration_pending: bool
    registered: bool
    id: UUID
    plugin_name: str
    plugin_role: Literal["getter", "processer", "pusher"]
    identifier: str
    needs_config_fix: bool
    config_errors: list[str]
    has_ui: bool
    ui_url: str | None
    created_at: datetime
    updated_at: datetime


class SavedInstance(APIModel):
    instance: InstanceOut
    config: SecretAwareConfig


class InstanceCreate(BaseModel):
    plugin_name: str
    identifier: str = Field(min_length=1)


class FlowOut(APIModel):
    id: UUID
    name: str
    nodes: list[UUID]
    image_mode: Literal["degrade", "strict"]
    baseline_completed_getter_ids: list[UUID] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class FlowCreate(BaseModel):
    name: str = ""
    nodes: list[UUID] = Field(min_length=1)
    image_mode: Literal["degrade", "strict"] = "degrade"


class FlowUpdate(BaseModel):
    name: str | None = None
    nodes: list[UUID] | None = Field(default=None, min_length=1)
    image_mode: Literal["degrade", "strict"] | None = None


class CronOut(APIModel):
    id: UUID
    flow_id: UUID
    expression: str
    enabled: bool
    timezone: str
    last_run_at: datetime | None
    created_at: datetime


class CronCreate(BaseModel):
    flow_id: UUID
    expression: str = Field(min_length=1)
    enabled: bool = True


class CronUpdate(BaseModel):
    flow_id: UUID | None = None
    expression: str | None = Field(default=None, min_length=1)
    enabled: bool | None = None


class NodeExecutionOut(APIModel):
    id: UUID
    node_index: int
    instance_id: UUID
    instance_label: str
    role: Literal["getter", "processer", "pusher"]
    status: NodeStatus
    started_at: datetime
    finished_at: datetime | None
    duration_ms: int | None
    items_in: int
    items_out: int
    message: str | None
    error_message: str | None
    retryable: bool


class FlowRunOut(APIModel):
    id: UUID
    flow_id: UUID | None
    flow_name: str
    kind: Literal["scheduled", "manual", "retry"]
    status: RunStatus
    parent_run_id: UUID | None
    is_baseline: bool
    push_dry_run: bool
    node_executions: list[NodeExecutionOut] = Field(default_factory=list)
    item_counts: dict[str, int] = Field(default_factory=dict)
    started_at: datetime | None
    finished_at: datetime | None
    duration_ms: int | None = None
    created_at: datetime


class NodeSnapshotOut(APIModel):
    node_index: int
    instance_id: UUID
    instance_label: str
    role: Literal["getter", "processer", "pusher"]
    status: SnapshotStatus
    recorded_at: datetime
    duration_ms: int
    title: str | None
    body: str | None
    details: list[str] = Field(default_factory=list)
    reason: str | None = None
    error: str | None = None


class PushDeliveryOut(APIModel):
    id: UUID
    node_index: int
    instance_id: UUID
    instance_label: str
    status: PushStatus
    payload: dict[str, Any] | None
    dry_run: bool
    call_id: str | None
    attempts: int
    retryable: bool
    last_error: str | None
    started_at: datetime | None
    finished_at: datetime | None


class FlowItemOut(APIModel):
    deliveries: list[PushDeliveryOut]
    id: UUID
    run_id: UUID
    flow_id: UUID | None
    message_id: UUID | None
    preview_title: str
    preview_excerpt: str
    status: ItemStatus
    current_node_id: UUID | None
    current_node_label: str | None
    last_error: str | None
    error_code: str | None
    retryable: bool
    auto_retry_at: datetime | None
    push_dry_run: bool
    retried_by_run_id: UUID | None
    snapshots: list[NodeSnapshotOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class RunIdOut(APIModel):
    run_id: UUID


class ManualSendInput(BaseModel):
    pusher_ids: list[UUID] = Field(min_length=1)
    message_ids: list[UUID] | None = None
    item_ids: list[UUID] | None = None


class ExecuteInput(BaseModel):
    include_nodes: list[UUID] | None = None


class MessageAuthor(APIModel):
    id: str | None = None
    name: str | None = None


class MessageOut(APIModel):
    id: UUID
    source_id: str
    covers: list[str]
    getter_plugin: str
    getter_instance_id: UUID
    getter_instance_label: str
    ts: datetime
    title: str | None
    author: MessageAuthor | None
    urls: list[str]
    body: str
    details: list[str]
    extra: dict[str, Any]
    created_at: datetime


class FileOut(APIModel):
    id: UUID
    filename: str
    mime: str
    size: int
    width: int | None
    height: int | None
    blob_sha256: str
    status: Literal["pending", "attached"]
    call_id: str | None
    ref_count: int
    preview_url: str
    public_url: str | None
    created_at: datetime


class AlertDeliveryOut(APIModel):
    id: UUID
    notification_id: UUID
    stage: NotificationStage
    recipient_instance_id: UUID
    recipient_label: str
    status: DeliveryStatus
    attempts: int
    next_retry_at: datetime | None
    sent_at: datetime | None
    last_error: str | None
    dry_run: bool


class AlertOut(APIModel):
    id: UUID
    kind: AlertKind
    title: str
    message: str
    plugin_name: str | None
    instance_id: UUID | None
    flow_id: UUID | None
    action_url: str | None
    severity: AlertSeverity
    status: AlertStatus
    merge_key: str
    occurrence_count: int
    last_occurred_at: datetime
    resolved_at: datetime | None
    last_notified_at: datetime | None
    pending_stage: NotificationStage | None
    pending_since: datetime | None
    created_at: datetime
    delivery_count: int
    deliveries: list[AlertDeliveryOut] = Field(default_factory=list)


class AlertRecipientCreate(BaseModel):
    instance_id: UUID
    min_severity: Literal["normal", "critical"] = "normal"
    notify_resolved: bool = True


class AlertRecipientUpdate(BaseModel):
    min_severity: Literal["normal", "critical"] | None = None
    notify_resolved: bool | None = None


class AlertRecipientOut(APIModel):
    instance_id: UUID
    plugin_name: str
    identifier: str
    min_severity: Literal["normal", "critical"]
    notify_resolved: bool
    added_at: datetime


class SummaryOut(APIModel):
    items_failed: int
    items_uncertain: int
    alerts_open: int
    alerts_open_critical: int
    alert_deliveries_failed: int


class SystemPolicy(APIModel):
    article_max_days: int = Field(ge=0)
    getter_failure_alert_after: list[Annotated[int, Field(ge=1)]] = Field(min_length=1)
    getter_fetch_retries: int = Field(ge=0)
    run_on_startup: bool
    flow_timeout_seconds: int = Field(gt=0)
    warning_retry_max_hours: int = Field(gt=0)


class SystemSettingsOut(APIModel):
    proxy: dict[str, str]
    policy: SystemPolicy
    timezone: str
    public_base_url: str
    push_dry_run: bool
    capabilities: HostCapabilities


class SystemSettingsInput(BaseModel):
    proxy: dict[Literal["http_proxy", "https_proxy", "no_proxy"], str | None] | None = None
    policy: SystemPolicy | None = None
    timezone: str | None = None
    public_base_url: str | None = None
    push_dry_run: bool | None = None


class PruneOut(APIModel):
    pruned_count: int


class SessionUser(APIModel):
    id: str
    name: str
    method: Literal["token", "oidc"]


class AuthSessionOut(APIModel):
    token: str = Field(
        description="Signed bearer on POST /auth/token only; empty on session introspection. Use the HttpOnly cookie in browsers."
    )
    user: SessionUser


class TokenLoginInput(BaseModel):
    token: str = Field(min_length=1)


class HostRegistration(BaseModel):
    join_secret: str = Field(min_length=1, json_schema_extra={"writeOnly": True})
    protocol_version: ProtocolVersion
    nonce: str = Field(min_length=1)
    url: HttpUrl
    manifest: PluginManifest


class HostCapabilities(APIModel):
    host_version: str
    protocol_version: ProtocolVersion
    host_boot_id: str
    markdown: Literal["pushikoo-md-1"]
    max_upload_bytes: int
    public_url_enabled: bool
    ui_proxy_enabled: bool


class HostRegistrationOut(APIModel):
    session_token: str
    host: HostCapabilities


class ProtocolIncompatibleOut(ErrorOut):
    code: Literal["protocol_incompatible"]
    retryable: Literal[False]
    protocol_version: ProtocolVersion


class HostHeartbeat(BaseModel):
    nonce: str = Field(min_length=1)
    calls: list[HeartbeatCall]


class HostHeartbeatOut(APIModel):
    host_boot_id: str


class UploadedFile(APIModel):
    id: UUID
    uri: str
