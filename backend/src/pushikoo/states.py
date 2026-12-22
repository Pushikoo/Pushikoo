from typing import Literal

Role = Literal["getter", "processer", "pusher"]
PluginStatus = Literal["online", "offline", "unknown", "incompatible"]
ImageMode = Literal["degrade", "strict"]
RunKind = Literal["scheduled", "manual", "retry"]
RunStatus = Literal["waiting", "running", "completed", "failed", "uncertain", "cancelled"]
NodeStatus = Literal["success", "running", "failed", "uncertain", "skipped", "baseline"]
ItemStatus = Literal["pending", "done", "dropped", "failed", "uncertain", "dismissed", "retried"]
SnapshotStatus = Literal["ok", "dropped", "failed", "uncertain", "dry_run"]
PushStatus = Literal["pending", "sending", "sent", "failed", "uncertain", "dismissed", "dry_run"]
AlertKind = Literal[
    "action_required",
    "duplicate_instance",
    "plugin_offline",
    "image_degraded",
    "push_uncertain",
    "fetch_failed",
    "config_invalid",
    "node_failed",
]
AlertSeverity = Literal["info", "normal", "critical"]
AlertStatus = Literal["open", "resolved"]
NotificationStage = Literal["opened", "escalated", "reminder", "resolved"]
DeliveryStatus = Literal["pending", "sent", "failed", "dry_run"]
FileStatus = Literal["pending", "attached"]
