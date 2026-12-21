import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@/i18n";
import type { FlowItem } from "@/api/types";
import { SnapshotDialog } from "./ExecutionsPage";

const now = "2026-12-22T00:00:00Z";

const sampleItem: FlowItem = {
  id: "item-1",
  run_id: "run-1",
  flow_id: "flow-1",
  message_id: "msg-1",
  preview_title: "空跑测试消息",
  preview_excerpt: "摘要内容",
  status: "done",
  current_node_id: "inst-p1",
  current_node_label: "pushikoo-pusher-onebot / demo",
  last_error: null,
  retryable: false,
  push_dry_run: true,
  retried_by_run_id: null,
  snapshots: [],
  deliveries: [
    {
      id: "del-sent",
      node_index: 2,
      instance_id: "inst-p1",
      instance_label: "pushikoo-pusher-onebot / group-a",
      status: "sent",
      payload: null,
      preview: [{ type: "text", text: "sent" }],
      dry_run: false,
      call_id: "call-1001",
      attempts: 1,
      retryable: false,
      last_error: null,
      started_at: now,
      finished_at: now,
    },
    {
      id: "del-dry",
      node_index: 3,
      instance_id: "inst-p2",
      instance_label: "pushikoo-pusher-email / ops",
      status: "dry_run",
      payload: {
        source_id: "simulated-42",
        title: "Simulated Alert",
      },
      preview: [{ type: "text", text: "Simulated Alert" }],
      dry_run: true,
      call_id: "call-1002",
      attempts: 0,
      retryable: false,
      last_error: null,
      started_at: now,
      finished_at: now,
    },
  ],
  created_at: now,
  updated_at: now,
};

describe("SnapshotDialog deliveries", () => {
  it("renders per-pusher outcomes including dry_run payload", () => {
    render(<SnapshotDialog item={sampleItem} onClose={() => {}} />);

    expect(screen.getByText("逐 Pusher 投递结果")).toBeInTheDocument();
    expect(screen.getByText("pushikoo-pusher-onebot / group-a")).toBeInTheDocument();
    expect(screen.getByText("已送达")).toBeInTheDocument();
    expect(screen.getByText(/call-1001/)).toBeInTheDocument();

    expect(screen.getByText("pushikoo-pusher-email / ops")).toBeInTheDocument();
    expect(screen.getByText("空跑（未发送）")).toBeInTheDocument();
    expect(screen.getByText("模拟将发出的内容与目标（payload）")).toBeInTheDocument();
    expect(screen.getByText(/simulated-42/)).toBeInTheDocument();
  });
});
