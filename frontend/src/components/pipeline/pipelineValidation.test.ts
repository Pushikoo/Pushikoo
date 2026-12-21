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
  it("accepts multiple getters -> processer -> multiple pushers", () => {
    const res = validatePipelineOrder(["g1", "g2", "p1", "s1", "s2"], map);
    expect(res.valid).toBe(true);
    expect(res.counts).toEqual({ getter: 2, processer: 1, pusher: 2 });
  });

  it("accepts pipelines without processers", () => {
    const res = validatePipelineOrder(["g1", "s1"], map);
    expect(res.valid).toBe(true);
    expect(res.counts).toEqual({ getter: 1, processer: 0, pusher: 1 });
  });

  it("rejects empty pipelines", () => {
    expect(validatePipelineOrder([], map)).toEqual({
      valid: false,
      code: "empty",
      counts: { getter: 0, processer: 0, pusher: 0 },
    });
  });

  it("rejects missing getter or missing pusher", () => {
    expect(validatePipelineOrder(["p1", "s1"], map).code).toBe("missingGetter");
    expect(validatePipelineOrder(["g1", "p1"], map).code).toBe("missingPusher");
  });

  it("rejects out-of-order roles", () => {
    expect(validatePipelineOrder(["g1", "s1", "p1"], map).code).toBe(
      "invalidOrder",
    );
    expect(validatePipelineOrder(["p1", "g1", "s1"], map).code).toBe(
      "invalidOrder",
    );
    expect(validatePipelineOrder(["g1", "s1", "g2"], map).code).toBe(
      "invalidOrder",
    );
  });

  it("rejects unknown instance IDs", () => {
    const res = validatePipelineOrder(["g1", "missing", "s1"], map);
    expect(res.valid).toBe(false);
    expect(res.code).toBe("unknownInstance");
    expect(res.unknownId).toBe("missing");
  });
});
