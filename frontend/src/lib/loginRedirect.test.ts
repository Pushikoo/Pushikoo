import { describe, expect, it } from "vitest";
import { isServerPage, loginPath, loginTarget } from "./loginRedirect";

describe("loginTarget", () => {
  it("accepts same-origin paths", () => {
    expect(loginTarget("?next=%2Fplugins%2Fweibo%2Fui%2Flogin%3Fa%3D1")).toBe(
      "/plugins/weibo/ui/login?a=1",
    );
    expect(loginTarget("?next=/alerts")).toBe("/alerts");
  });

  it("rejects other origins and loops", () => {
    for (const next of ["https://evil.test", "//evil.test", "/%2F%2Fevil.test", "/a\\b", "/login", "/login?next=/"]) {
      expect(loginTarget(`?${new URLSearchParams({ next })}`)).toBeNull();
    }
    expect(loginTarget("")).toBeNull();
    expect(loginTarget("?next=%E0%A4%A")).toBeNull();
  });
});

describe("helpers", () => {
  it("detects plugin pages and builds login paths", () => {
    expect(isServerPage("/plugins/weibo/ui/login")).toBe(true);
    expect(isServerPage("/plugins")).toBe(false);
    expect(loginPath("/")).toBe("/login");
    expect(loginPath("/alerts?page=2")).toBe("/login?next=%2Falerts%3Fpage%3D2");
  });
});
