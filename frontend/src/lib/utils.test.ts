import { describe, expect, it } from "vitest";
import { formatDateTime, formatUtcOffset } from "./utils";

describe("formatUtcOffset", () => {
  const instant = new Date("2026-12-23T00:37:03Z");

  it("labels whole-hour, fractional and zero offsets", () => {
    expect(formatUtcOffset(instant, "Asia/Shanghai")).toBe("UTC+8");
    expect(formatUtcOffset(instant, "Asia/Tokyo")).toBe("UTC+9");
    expect(formatUtcOffset(instant, "Asia/Kolkata")).toBe("UTC+5:30");
    expect(formatUtcOffset(instant, "America/New_York")).toBe("UTC-5");
    expect(formatUtcOffset(instant, "UTC")).toBe("UTC");
  });

  it("follows daylight saving time of the instant", () => {
    expect(formatUtcOffset(new Date("2026-07-01T00:00:00Z"), "America/New_York")).toBe("UTC-4");
  });
});

describe("formatDateTime", () => {
  it("always ends with the UTC offset of the zone used", () => {
    expect(formatDateTime("2026-12-23T00:37:03Z", "zh-CN", "Asia/Tokyo")).toBe(
      "2026/12/23 09:37:03 UTC+9",
    );
    expect(formatDateTime("2026-12-23T00:37:03Z", "en-US", "UTC")).toMatch(/ UTC$/);
  });

  it("uses the browser zone when none is given and still names it", () => {
    expect(formatDateTime("2026-12-23T00:37:03Z", "zh-CN")).toMatch(/ UTC([+-]\d{1,2}(:\d{2})?)?$/);
  });

  it("keeps placeholders for missing or invalid values", () => {
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime("not-a-date")).toBe("not-a-date");
  });
});
