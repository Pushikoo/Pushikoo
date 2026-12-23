import { describe, expect, it } from "vitest";
import {
  formatInstanceLabel,
  parseInstanceLabel,
  shortPluginName,
} from "./pluginName";

describe("pluginName helpers", () => {
  it("shortens prefix-role and suffix-role pushikoo plugin names", () => {
    expect(shortPluginName("pushikoo-weibo-getter")).toBe("weibo");
    expect(shortPluginName("pushikoo-getter-weibo")).toBe("weibo");
    expect(shortPluginName("pushikoo-pusher-onebot")).toBe("onebot");
    expect(shortPluginName("pushikoo-onebot-pusher")).toBe("onebot");
    expect(shortPluginName("pushikoo-filter-processer")).toBe("filter");
    expect(shortPluginName("pushikoo-processer-dedup")).toBe("dedup");
    expect(shortPluginName("custom-plugin")).toBe("custom-plugin");
  });

  it("parses dot-separated real backend instance labels", () => {
    const parsed = parseInstanceLabel("pushikoo-pusher-onebot.AmiyaToLangwo");
    expect(parsed.fullPlugin).toBe("pushikoo-pusher-onebot");
    expect(parsed.shortPlugin).toBe("onebot");
    expect(parsed.instanceName).toBe("AmiyaToLangwo");
    expect(parsed.display).toBe("onebot · AmiyaToLangwo");
    expect(parsed.fullLabel).toBe("pushikoo-pusher-onebot.AmiyaToLangwo");
  });

  it("parses slash-separated instance labels", () => {
    const parsed = parseInstanceLabel("pushikoo-weibo-getter / ArkNGroup");
    expect(parsed.fullPlugin).toBe("pushikoo-weibo-getter");
    expect(parsed.shortPlugin).toBe("weibo");
    expect(parsed.instanceName).toBe("ArkNGroup");
    expect(parsed.display).toBe("weibo · ArkNGroup");
  });

  it("formats explicit plugin name and identifier pairs", () => {
    expect(formatInstanceLabel("pushikoo-pusher-dingtalk", "ops-group")).toBe(
      "dingtalk · ops-group",
    );
  });
});
