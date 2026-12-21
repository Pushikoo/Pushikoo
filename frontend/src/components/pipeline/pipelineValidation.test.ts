import { describe, expect, it } from "vitest";
import { validatePipelineOrder } from "./pipelineValidation";

const map = {
  g1: { id: "g1", plugin_role: "getter" as const },
  g2: { id: "g2", plugin_role: "getter" as const },
  p1: { id: "p1", plugin_role: "processer" as const },
  s1: { id: "s1", plugin_role: "pusher" as const },
  s2: { id: "s2", plugin_role: "pusher" as const },
};

describe("validatePipelineOrder", () => {
  it("accepts classic getter -> processer -> pusher pipelines", () => {
    const res = validatePipelineOrder(["g1", "g2", "p1", "s1", "s2"], map);
    expect(res.valid).toBe(true);
    expect(res.warning).toBeUndefined();
    expect(res.trailingCount).toBe(0);
    expect(res.counts).toEqual({ getter: 2, processer: 1, pusher: 2 });
  });

  it("accepts free-order pipelines starting with a getter and ending with a pusher", () => {
    const res = validatePipelineOrder(["g1", "s1", "g2", "p1", "s2"], map);
    expect(res.valid).toBe(true);
    expect(res.warning).toBeUndefined();
    expect(res.lastPusherIndex).toBe(4);
    expect(res.counts).toEqual({ getter: 2, processer: 1, pusher: 2 });
  });

  it("accepts pipelines without processers", () => {
    const res = validatePipelineOrder(["g1", "s1"], map);
    expect(res.valid).toBe(true);
    expect(res.warning).toBeUndefined();
    expect(res.counts).toEqual({ getter: 1, processer: 0, pusher: 1 });
  });

  it("warns but stays valid when nodes appear after the last pusher", () => {
    const res1 = validatePipelineOrder(["g1", "s1", "p1"], map);
    expect(res1.valid).toBe(true);
    expect(res1.warning).toBe("trailingNodesAfterPusher");
    expect(res1.trailingCount).toBe(1);
    expect(res1.lastPusherIndex).toBe(1);

    const res2 = validatePipelineOrder(["g1", "s1", "g2", "p1"], map);
    expect(res2.valid).toBe(true);
    expect(res2.warning).toBe("trailingNodesAfterPusher");
    expect(res2.trailingCount).toBe(2);
    expect(res2.lastPusherIndex).toBe(1);
  });

  it("rejects empty pipelines", () => {
    const res = validatePipelineOrder([], map);
    expect(res.valid).toBe(false);
    expect(res.code).toBe("empty");
  });

  it("rejects pipelines with no getter", () => {
    expect(validatePipelineOrder(["p1", "s1"], map).code).toBe("missingGetter");
  });

  it("rejects pipelines whose first node is not a getter", () => {
    expect(validatePipelineOrder(["p1", "g1", "s1"], map).code).toBe(
      "firstNodeNotGetter",
    );
    expect(validatePipelineOrder(["s1", "g1", "s2"], map).code).toBe(
      "firstNodeNotGetter",
    );
  });

  it("rejects pipelines with no pusher", () => {
    expect(validatePipelineOrder(["g1", "p1"], map).code).toBe("missingPusher");
  });

  it("rejects unknown instance IDs", () => {
    const res = validatePipelineOrder(["g1", "missing", "s1"], map);
    expect(res.valid).toBe(false);
    expect(res.code).toBe("unknownInstance");
    expect(res.unknownId).toBe("missing");
  });
});
