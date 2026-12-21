import { describe, expect, it } from "vitest";
import {
  describeCron,
  getNextCronRuns,
  parseCronExpression,
} from "./cronUtils";

describe("cronUtils (5/6/7 field compatibility)", () => {
  it("parses 5-field expressions (min hour dom month dow)", () => {
    const parsed = parseCronExpression("0,30 23,0-6 * * *");
    expect(parsed.valid).toBe(true);
    expect(parsed.fieldCount).toBe(5);
    expect(parsed.fields?.second).toBe("0");
    expect(parsed.fields?.minute).toBe("0,30");
    expect(parsed.fields?.hour).toBe("23,0-6");
  });

  it("parses 6-field expressions (sec min hour dom month dow)", () => {
    const parsed = parseCronExpression("59 */5 7-22 * * *");
    expect(parsed.valid).toBe(true);
    expect(parsed.fieldCount).toBe(6);
    expect(parsed.fields?.second).toBe("59");
    expect(parsed.fields?.minute).toBe("*/5");
    expect(parsed.fields?.hour).toBe("7-22");
  });

  it("parses 7-field expressions (sec min hour dom month dow year)", () => {
    const parsed = parseCronExpression("0 0 8 * * * 2027");
    expect(parsed.valid).toBe(true);
    expect(parsed.fieldCount).toBe(7);
    expect(parsed.fields?.year).toBe("2027");
  });

  it("rejects invalid field counts and out-of-range values", () => {
    expect(parseCronExpression("* * * *").valid).toBe(false);
    expect(parseCronExpression("0 0 8 * * * 2027 extra").valid).toBe(false);
    expect(parseCronExpression("60 * * * *").valid).toBe(false);
    expect(parseCronExpression("0 24 * * *").valid).toBe(false);
    expect(parseCronExpression("0 0 8 * * * 27").valid).toBe(false);
    expect(parseCronExpression("").valid).toBe(false);
  });

  it("computes next fire times in the requested timezone", () => {
    // 2026-12-21T06:59:01+08:00 == 2026-12-20T22:59:01Z
    const base = new Date("2026-12-20T22:59:01Z");

    const runs5 = getNextCronRuns("0 * * * *", 2, "Asia/Shanghai", base);
    expect(runs5.map((d) => d.toISOString())).toEqual([
      "2026-12-20T23:00:00.000Z", // 07:00 CST
      "2026-12-21T00:00:00.000Z", // 08:00 CST
    ]);

    const runs6 = getNextCronRuns("59 */5 7-22 * * *", 2, "Asia/Shanghai", base);
    expect(runs6.map((d) => d.toISOString())).toEqual([
      "2026-12-20T23:00:59.000Z", // 07:00:59 CST
      "2026-12-20T23:05:59.000Z", // 07:05:59 CST
    ]);

    const runs7 = getNextCronRuns("0 0 8 * * * 2027", 2, "Asia/Shanghai", base);
    expect(runs7.map((d) => d.toISOString())).toEqual([
      "2027-01-01T00:00:00.000Z", // 2027-01-01 08:00 CST
      "2027-01-02T00:00:00.000Z", // 2027-01-02 08:00 CST
    ]);
  });

  it("generates human-readable descriptions in zh and en", () => {
    expect(describeCron("0 * * * *", "zh").length).toBeGreaterThan(0);
    expect(describeCron("0 * * * *", "en").toLowerCase()).toContain("hour");
  });
});
