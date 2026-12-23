import { describe, expect, it } from "vitest";
import {
  buildPreviewText,
  decodeHtmlEntities,
  markdownToPlainText,
} from "./markdownText";

describe("markdownText helpers", () => {
  it("decodes numeric and named HTML entities", () => {
    expect(decodeHtmlEntities("Hello&#32;World&#10;Next&amp;More&#x21;")).toBe(
      "Hello World\nNext&More!",
    );
  });

  it("strips escapes, entities, links, and pushikoo images into plain text", () => {
    const raw =
      "\\# 标题&#32;内容&#10;![](pushikoo://files/abc-123) 查看 [详情](https://example.com) **加粗**";
    expect(markdownToPlainText(raw, "[图片]")).toBe(
      "# 标题 内容 [图片] 查看 详情 加粗",
    );
  });

  it("handles truncated image markdown at the end of excerpts", () => {
    expect(
      markdownToPlainText("正文内容 [图片：配图1](pushikoo://files/abcd", "[图片]"),
    ).toBe("正文内容 图片：配图1");
    expect(
      markdownToPlainText("正文内容 ![](pushikoo://files/abcd", "[图片]"),
    ).toBe("正文内容 [图片]");
  });

  it("uses body opening as title when title is empty", () => {
    const result = buildPreviewText("", "第一句很长的微博正文内容用于测试无标题截取逻辑".repeat(3), {
      imagePlaceholder: "[图片]",
      maxTitleChars: 20,
      emptyFallback: "—",
    });
    expect(result.derivedFromBody).toBe(true);
    expect(result.title.endsWith("…")).toBe(true);
    expect(result.excerpt).toBe("");
  });

  it("keeps cleaned title and excerpt when title exists", () => {
    const result = buildPreviewText("\\# 公告", "详细说明&#32;![](pushikoo://files/1)", {
      imagePlaceholder: "[图片]",
    });
    expect(result.derivedFromBody).toBe(false);
    expect(result.title).toBe("# 公告");
    expect(result.excerpt).toBe("详细说明 [图片]");
  });
});
