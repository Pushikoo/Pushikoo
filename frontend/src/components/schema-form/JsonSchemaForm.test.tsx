import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import i18n from "@/i18n";
import type { JsonSchema } from "@/api/types";
import { JsonSchemaForm } from "./JsonSchemaForm";
import { localizeSchema } from "./schemaHelpers";
import type { RJSFSchema } from "@rjsf/utils";
import {
  mergeWriteOnlyFields,
  redactWriteOnlyFields,
} from "@/api/mock/secretUtils";

const schema: JsonSchema = {
  type: "object",
  properties: {
    bots: {
      type: "object",
      title: "Bots",
      additionalProperties: {
        type: "object",
        required: ["url"],
        properties: {
          url: { type: "string", title: "API Base URL" },
          token: { type: "string", title: "Access Token", writeOnly: true },
        },
      },
    },
  },
};

function Harness({
  initial,
  setSecretPaths,
  onCapture,
}: {
  initial: Record<string, unknown>;
  setSecretPaths: string[];
  onCapture: (val: unknown) => void;
}) {
  const [val, setVal] = useState<unknown>(initial);
  return (
    <JsonSchemaForm
      schema={schema}
      value={val}
      onChange={(next) => {
        setVal(next);
        onCapture(next);
      }}
      setSecretPaths={setSecretPaths}
    />
  );
}

describe("JsonSchemaForm writeOnly states", () => {
  it("shows '已设置' and supports Keep / Clear / Overwrite transitions", async () => {
    const user = userEvent.setup();
    let latest: unknown = {
      bots: { amiya: { url: "http://napcat:3000" } },
    };

    render(
      <Harness
        initial={latest as Record<string, unknown>}
        setSecretPaths={["bots.amiya.token"]}
        onCapture={(v) => {
          latest = v;
        }}
      />,
    );

    // Displays Set badge
    expect(screen.getByText("已设置")).toBeInTheDocument();

    // Switch to Clear -> payload sets null
    await user.click(screen.getByRole("button", { name: "清空" }));
    expect(
      (latest as { bots: { amiya: { token: unknown } } }).bots.amiya.token,
    ).toBeNull();

    // Switch to Overwrite -> type new value
    await user.click(screen.getByRole("button", { name: "覆盖" }));
    const input = screen.getByPlaceholderText("输入新的密钥值以覆盖…");
    await user.type(input, "new-secret-123");
    expect(
      (latest as { bots: { amiya: { token: unknown } } }).bots.amiya.token,
    ).toBe("new-secret-123");

    // Switch back to Keep -> key omitted (undefined)
    await user.click(screen.getByRole("button", { name: "保留" }));
    expect(
      "token" in (latest as { bots: { amiya: Record<string, unknown> } }).bots.amiya,
    ).toBe(false);
  });

  it("redacts, preserves, clears, overwrites, and removes dictionary secrets", () => {
    const stored = {
      bots: {
        amiya: { url: "http://napcat:3000", token: "old-a" },
        backup: { url: "http://backup:3000", token: "old-b" },
      },
    };

    const redacted = redactWriteOnlyFields(stored, schema);
    expect(redacted.setSecretPaths).toEqual([
      "bots.amiya.token",
      "bots.backup.token",
    ]);
    expect(
      (redacted.data as { bots: { amiya: Record<string, unknown> } }).bots.amiya,
    ).toEqual({ url: "http://napcat:3000" });

    // Keep amiya (omitted), clear backup? No, delete backup entry completely
    const kept = mergeWriteOnlyFields(
      stored,
      { bots: { amiya: { url: "http://napcat:3000" } } },
      schema,
    ) as typeof stored;
    expect(kept.bots.amiya.token).toBe("old-a");
    expect("backup" in kept.bots).toBe(false);

    // Clear with explicit null
    const cleared = mergeWriteOnlyFields(
      stored,
      { bots: { amiya: { url: "http://napcat:3000", token: null } } },
      schema,
    ) as typeof stored;
    expect(cleared.bots.amiya.token).toBe("");

    // Overwrite with string value
    const overwritten = mergeWriteOnlyFields(
      stored,
      { bots: { amiya: { url: "http://napcat:3000", token: "fresh-token" } } },
      schema,
    ) as typeof stored;
    expect(overwritten.bots.amiya.token).toBe("fresh-token");
  });
});

describe("JsonSchemaForm RJSF nested & nullable fields", () => {
  it("toggles Pydantic-style nullable array and collapses nested object sections", async () => {
    const user = userEvent.setup();
    const testGetterSchema: JsonSchema = {
      type: "object",
      properties: {
        mockapi_delay: {
          type: "number",
          title: "Mockapi Delay",
          description: "每次模拟 API 调用的延迟（秒）",
          minimum: 0,
        },
        get_list_option: {
          type: "object",
          title: "GetListOption",
          properties: {
            ids: {
              title: "Ids",
              description: "端到端测试用固定列表；设置后覆盖 count",
              anyOf: [
                { type: "array", items: { type: "string" } },
                { type: "null" },
              ],
            },
            count: {
              type: "integer",
              title: "Count",
              description: "模拟列表长度；增加此值可产生新 ID",
              minimum: 0,
            },
          },
        },
      },
    };

    let latest: unknown = {
      mockapi_delay: 0.5,
      get_list_option: { ids: null, count: 5 },
    };

    function TestGetterHarness() {
      const [val, setVal] = useState<unknown>(latest);
      return (
        <JsonSchemaForm
          schema={testGetterSchema}
          value={val}
          onChange={(next) => {
            setVal(next);
            latest = next;
          }}
          setSecretPaths={[]}
        />
      );
    }

    render(<TestGetterHarness />);

    // Nested object header is rendered & collapsible
    expect(screen.getByText("GetListOption")).toBeInTheDocument();
    // Nullable field displays clean "留空" state (no raw "array | 空值 (null)" switcher)
    expect(screen.queryByRole("button", { name: "array" })).not.toBeInTheDocument();
    expect(screen.getByText("留空")).toBeInTheDocument();

    // Toggle Ids on -> initializes empty array and shows "添加项"
    const toggle = screen.getByRole("switch");
    await user.click(toggle);
    expect(screen.getByText("已启用")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "添加项" }));
    expect(
      (latest as { get_list_option: { ids: unknown[] } }).get_list_option.ids,
    ).toHaveLength(1);

    // Toggle Ids back off -> sets null
    await user.click(toggle);
    expect(
      (latest as { get_list_option: { ids: unknown } }).get_list_option.ids,
    ).toBeNull();
  });
});

describe("JsonSchemaForm secret defect regressions", () => {
  it("renders nullable writeOnly fields as secretField in outer, inner, type-array, and $ref forms", async () => {
    const user = userEvent.setup();
    const mixedSecretSchema: JsonSchema = {
      type: "object",
      $defs: {
        RefSecret: {
          type: "string",
          title: "Ref Secret",
          writeOnly: true,
        },
        RefNullableSecret: {
          anyOf: [{ type: "string" }, { type: "null" }],
          title: "Ref Nullable Secret",
          writeOnly: true,
        },
      },
      properties: {
        outer_nullable: {
          anyOf: [{ type: "string" }, { type: "null" }],
          title: "Token",
          writeOnly: true,
          default: null,
          minLength: 4,
          description: "OneBot access token",
        },
        inner_nullable: {
          anyOf: [
            { type: "string", writeOnly: true, minLength: 3 },
            { type: "null" },
          ],
          title: "Inner Token",
        },
        type_array_nullable: {
          type: ["string", "null"],
          title: "Type Array Token",
          writeOnly: true,
          default: null,
        },
        ref_secret: {
          $ref: "#/$defs/RefSecret",
        },
        ref_nullable_secret: {
          $ref: "#/$defs/RefNullableSecret",
        },
        sibling_url: {
          type: "string",
          title: "URL",
        },
      },
    };

    let latest: unknown = { sibling_url: "http://napcat:3000" };
    function SecretHarness() {
      const [val, setVal] = useState<unknown>(latest);
      return (
        <JsonSchemaForm
          schema={mixedSecretSchema}
          value={val}
          onChange={(next) => {
            setVal(next);
            latest = next;
          }}
          setSecretPaths={[
            "outer_nullable",
            "inner_nullable",
            "type_array_nullable",
            "ref_secret",
            "ref_nullable_secret",
          ]}
        />
      );
    }

    render(<SecretHarness />);

    // All 5 secrets must render as secretField showing "已设置" (not plain text inputs or nullable switches)
    expect(screen.getAllByText("已设置")).toHaveLength(5);
    expect(screen.queryAllByRole("switch")).toHaveLength(0);

    // Editing sibling field must NOT leak `default: null` into writeOnly fields
    await user.type(screen.getByLabelText("URL"), "/api");
    const obj = latest as Record<string, unknown>;
    expect("outer_nullable" in obj).toBe(false);
    expect("type_array_nullable" in obj).toBe(false);

    // Overwrite renders password input (never plaintext) and preserves outer constraints (minLength: 4)
    const tokenGroup = screen.getByRole("group", { name: "Token" });
    await user.click(
      Array.from(tokenGroup.querySelectorAll("button")).find(
        (b) => b.textContent === "覆盖",
      )!,
    );
    const pwdInput = screen.getByPlaceholderText("输入新的密钥值以覆盖…");
    expect(pwdInput).toHaveAttribute("type", "password");
    await user.type(pwdInput, "ab");
    expect(screen.getByText("长度至少为 4 个字符")).toBeInTheDocument();
    await user.type(pwdInput, "cd");
    expect((latest as Record<string, unknown>).outer_nullable).toBe("abcd");
    expect(screen.queryByText("长度至少为 4 个字符")).not.toBeInTheDocument();

    // Clear sets explicit null
    await user.click(
      Array.from(tokenGroup.querySelectorAll("button")).find(
        (b) => b.textContent === "清空",
      )!,
    );
    expect((latest as Record<string, unknown>).outer_nullable).toBeNull();
  });

  it("matches backend-escaped secret paths when dictionary keys contain dot or backslash", () => {
    const dottedSchema: JsonSchema = {
      type: "object",
      properties: {
        bots: {
          type: "object",
          title: "Bots",
          additionalProperties: {
            type: "object",
            properties: {
              token: { type: "string", title: "Token", writeOnly: true },
            },
          },
        },
      },
    };

    render(
      <JsonSchemaForm
        schema={dottedSchema}
        value={{
          bots: {
            "a.b": {},
            "c\\d": {},
            "e.f\\g": {},
          },
        }}
        onChange={() => {}}
        setSecretPaths={[
          "bots.a\\.b.token",
          "bots.c\\\\d.token",
          "bots.e\\.f\\\\g.token",
        ]}
      />,
    );

    expect(screen.getAllByText("已设置")).toHaveLength(3);
  });

  it("suppresses required errors for saved writeOnly secrets (top-level, dict, special keys) while keeping errors for unsaved ones", async () => {
    const user = userEvent.setup();
    const reqSecretSchema: JsonSchema = {
      type: "object",
      required: ["top_saved", "top_missing"],
      properties: {
        top_saved: { type: "string", title: "Top Saved", writeOnly: true },
        top_missing: { type: "string", title: "Top Missing", writeOnly: true },
        m: {
          type: "object",
          additionalProperties: {
            type: "object",
            required: ["k"],
            properties: {
              k: { type: "string", title: "Key Secret", writeOnly: true },
            },
          },
        },
        note: { type: "string", title: "Note" },
      },
    };

    let lastErrorCount = -1;
    function ReqHarness() {
      const [val, setVal] = useState<unknown>({
        m: {
          xy: {},
          "x.y": {},
          "a\\b": {},
          unsaved: {},
        },
      });
      return (
        <JsonSchemaForm
          schema={reqSecretSchema}
          value={val}
          onChange={setVal}
          setSecretPaths={[
            "top_saved",
            "m.xy.k",
            "m.x\\.y.k",
            "m.a\\\\b.k",
          ]}
          onErrorCountChange={(c) => {
            lastErrorCount = c;
          }}
        />
      );
    }

    render(<ReqHarness />);
    // Trigger onChange once so errorCount callback runs
    await user.type(screen.getByLabelText("Note"), "x");

    // Only top_missing and m.unsaved.k should report required error (2 total, not 6)
    expect(screen.getAllByText("此项为必填")).toHaveLength(2);
    expect(lastErrorCount).toBe(2);

    // Clearing a dotted-key saved secret must NOT trigger a type validation error
    const keySecretGroups = screen.getAllByRole("group", { name: "Key Secret" });
    // index 1 corresponds to `m["x.y"].k`
    await user.click(
      Array.from(keySecretGroups[1]!.querySelectorAll("button")).find(
        (b) => b.textContent === "清空",
      )!,
    );
    expect(screen.queryByText(/格式应为/)).not.toBeInTheDocument();
  });
});

describe("JsonSchemaForm x-i18n localization", () => {
  it("switches zh/en/ja labels, falls back zh-CN -> zh -> original field-by-field, and preserves unsaved values", async () => {
    const user = userEvent.setup();
    const origLang = i18n.language;
    const i18nSchema: JsonSchema = {
      type: "object",
      properties: {
        user_id: {
          type: "string",
          title: "User ID",
          description: "Raw user ID desc",
          "x-i18n": {
            zh: { title: "用户 ID", description: "用于标识用户" },
            "zh-CN": { title: "简体用户 ID" },
            en: { title: "User ID (EN)", description: "Identifies the user" },
            ja: { title: "ユーザーID", description: "ユーザー識別子" },
          },
        },
        partial_field: {
          type: "string",
          title: "Original Title",
          description: "Original Description",
          "x-i18n": {
            zh: { title: "仅翻译标题", description: "   " },
            en: { description: "Only translated desc" },
          },
        },
      },
    };

    let latest: unknown = { user_id: "alice", partial_field: "init" };
    function I18nHarness() {
      const [val, setVal] = useState<unknown>(latest);
      return (
        <JsonSchemaForm
          schema={i18nSchema}
          value={val}
          onChange={(next) => {
            setVal(next);
            latest = next;
          }}
          setSecretPaths={[]}
        />
      );
    }

    try {
      await act(async () => {
        await i18n.changeLanguage("zh");
      });
      render(<I18nHarness />);

      // zh labels + blank description falls back to original
      expect(screen.getByText("用户 ID")).toBeInTheDocument();
      expect(screen.getByText("用于标识用户")).toBeInTheDocument();
      expect(screen.getByText("仅翻译标题")).toBeInTheDocument();
      expect(screen.getByText("Original Description")).toBeInTheDocument();

      // Edit field before switching language
      const input = screen.getByDisplayValue("alice");
      await user.clear(input);
      await user.type(input, "unsaved-bob");

      // Switch to zh-CN -> title uses zh-CN, description falls back to zh
      await act(async () => {
        await i18n.changeLanguage("zh-CN");
      });
      expect(screen.getByText("简体用户 ID")).toBeInTheDocument();
      expect(screen.getByText("用于标识用户")).toBeInTheDocument();
      expect(screen.getByDisplayValue("unsaved-bob")).toBeInTheDocument();

      // Switch to en -> partial field keeps original title, updates desc
      await act(async () => {
        await i18n.changeLanguage("en");
      });
      expect(screen.getByText("User ID (EN)")).toBeInTheDocument();
      expect(screen.getByText("Identifies the user")).toBeInTheDocument();
      expect(screen.getByText("Original Title")).toBeInTheDocument();
      expect(screen.getByText("Only translated desc")).toBeInTheDocument();
      expect(screen.getByDisplayValue("unsaved-bob")).toBeInTheDocument();

      // Switch to ja
      await act(async () => {
        await i18n.changeLanguage("ja");
      });
      expect(screen.getByText("ユーザーID")).toBeInTheDocument();
      expect(screen.getByText("ユーザー識別子")).toBeInTheDocument();
      expect(screen.getByDisplayValue("unsaved-bob")).toBeInTheDocument();
      expect((latest as { user_id: string }).user_id).toBe("unsaved-bob");
    } finally {
      await act(async () => {
        await i18n.changeLanguage(origLang);
      });
    }
  });

  it("localizes $ref (outer overrides inner), nullable, dict, array, and anyOf branches without mutating input", () => {
    const complexSchema: JsonSchema = {
      type: "object",
      $defs: {
        SharedStr: {
          type: "string",
          title: "Inner Raw",
          description: "Inner Raw Desc",
          "x-i18n": {
            zh: { title: "内层标题", description: "内层说明" },
          },
        },
      },
      properties: {
        outer_raw_override: {
          $ref: "#/$defs/SharedStr",
          title: "Outer Raw Title",
        },
        outer_i18n_override: {
          $ref: "#/$defs/SharedStr",
          "x-i18n": {
            zh: { title: "外层译文标题" },
          },
        },
        opt_num: {
          anyOf: [{ type: "integer" }, { type: "null" }],
          title: "Opt Num",
          "x-i18n": {
            zh: { title: "可选数字", description: "留空不限制" },
          },
        },
        dict_map: {
          type: "object",
          title: "Dict",
          "x-i18n": { zh: { title: "字典配置" } },
          additionalProperties: {
            type: "object",
            properties: {
              endpoint: {
                type: "string",
                title: "Endpoint",
                "x-i18n": { zh: { title: "接口地址" } },
              },
            },
          },
        },
        tag_list: {
          type: "array",
          title: "Tags",
          "x-i18n": { zh: { title: "标签列表" } },
          items: {
            type: "object",
            properties: {
              label: {
                type: "string",
                title: "Label",
                "x-i18n": { zh: { title: "标签名" } },
              },
            },
          },
        },
        action: {
          title: "Action",
          "x-i18n": { zh: { title: "处理动作" } },
          anyOf: [
            {
              type: "object",
              title: "Replace",
              "x-i18n": { zh: { title: "替换文本" } },
              properties: {
                kind: { const: "replace", type: "string", default: "replace" },
                text: {
                  type: "string",
                  title: "Text",
                  "x-i18n": { zh: { title: "替换内容" } },
                },
              },
            },
            {
              type: "object",
              title: "Drop",
              "x-i18n": { zh: { title: "丢弃消息" } },
              properties: {
                kind: { const: "drop", type: "string", default: "drop" },
              },
            },
          ],
        },
      },
    };

    const localized = localizeSchema(
      complexSchema as unknown as RJSFSchema,
      "zh",
    );
    // Original schema still has x-i18n (pure function, no mutation)
    expect("x-i18n" in complexSchema.properties!.opt_num!).toBe(true);
    expect("x-i18n" in (localized.properties!.opt_num as RJSFSchema)).toBe(false);

    render(
      <JsonSchemaForm
        schema={complexSchema}
        value={{
          dict_map: { main: { endpoint: "https://example.com" } },
          tag_list: [{ label: "news" }],
          action: { kind: "replace", text: "hi" },
        }}
        onChange={() => {}}
        setSecretPaths={[]}
      />,
    );

    // Outer raw title MUST beat inner $ref translated title; inner desc still applies
    expect(screen.getByText("Outer Raw Title")).toBeInTheDocument();
    expect(screen.queryByText("内层标题")).not.toBeInTheDocument();
    expect(screen.getAllByText("内层说明")).toHaveLength(2);
    // Outer x-i18n overrides inner $ref title
    expect(screen.getByText("外层译文标题")).toBeInTheDocument();
    // Nullable, dict, array, anyOf
    expect(screen.getByText("可选数字")).toBeInTheDocument();
    expect(screen.getByText("留空不限制")).toBeInTheDocument();
    expect(screen.getByText("字典配置")).toBeInTheDocument();
    expect(screen.getByText("接口地址")).toBeInTheDocument();
    expect(screen.getByText("标签列表")).toBeInTheDocument();
    expect(screen.getByText("标签名")).toBeInTheDocument();
    expect(screen.getByText("处理动作")).toBeInTheDocument();
    expect(screen.getByText("替换内容")).toBeInTheDocument();
    // Verify localized anyOf branch titles appear in the serialized localized schema
    const actionBranches = (
      (localized.properties!.action as RJSFSchema).anyOf ?? []
    ) as RJSFSchema[];
    expect(actionBranches[0]!.title).toBe("替换文本");
    expect(actionBranches[1]!.title).toBe("丢弃消息");
  });

  it("does not touch properties named title/x-i18n, non-schema keywords, keeps writeOnly behavior, and renders plain text", async () => {
    const user = userEvent.setup();
    const specialSchema: JsonSchema = {
      type: "object",
      properties: {
        title: {
          type: "string",
          title: "Field Named Title",
          "x-i18n": { zh: { title: "名为 title 的字段" } },
          default: {
            title: "Keep Default Title",
            "x-i18n": { zh: { title: "DO NOT LOCALIZE" } },
          },
        },
        "x-i18n": {
          type: "string",
          title: "Field Named x-i18n",
          "x-i18n": {
            zh: {
              title: "<b>名为 x-i18n 的字段</b>",
              description: "<img src=x onerror=alert(1)>",
            },
          },
          const: "raw-const",
        },
        secret_tok: {
          anyOf: [{ type: "string" }, { type: "null" }],
          title: "Secret Token",
          writeOnly: true,
          "x-i18n": {
            zh: { title: "密钥令牌", description: "安全凭据" },
          },
        },
      },
    };

    const localized = localizeSchema(
      specialSchema as unknown as RJSFSchema,
      "zh",
    );
    const titleProp = localized.properties!.title as RJSFSchema;
    const xi18nProp = localized.properties!["x-i18n"] as RJSFSchema;
    // Property named "title" and "x-i18n" preserved as keys, default untouched
    expect(titleProp.title).toBe("名为 title 的字段");
    expect(titleProp.default).toEqual({
      title: "Keep Default Title",
      "x-i18n": { zh: { title: "DO NOT LOCALIZE" } },
    });
    expect(xi18nProp.const).toBe("raw-const");
    expect("x-i18n" in xi18nProp).toBe(false);

    let latest: unknown = {};
    function SpecialHarness() {
      const [val, setVal] = useState<unknown>(latest);
      return (
        <JsonSchemaForm
          schema={specialSchema}
          value={val}
          onChange={(next) => {
            setVal(next);
            latest = next;
          }}
          setSecretPaths={["secret_tok"]}
        />
      );
    }

    const { container } = render(<SpecialHarness />);
    // HTML tags rendered strictly as literal text, never injected as DOM nodes
    expect(screen.getByText("<b>名为 x-i18n 的字段</b>")).toBeInTheDocument();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("img")).toBeNull();

    // writeOnly with x-i18n still renders secretField and supports Clear / Overwrite / Keep
    expect(screen.getByText("密钥令牌")).toBeInTheDocument();
    expect(screen.getByText("安全凭据")).toBeInTheDocument();
    expect(screen.getByText("已设置")).toBeInTheDocument();
    const grp = screen.getByRole("group", { name: "密钥令牌" });
    await user.click(
      Array.from(grp.querySelectorAll("button")).find(
        (b) => b.textContent === "清空",
      )!,
    );
    expect((latest as Record<string, unknown>).secret_tok).toBeNull();
    await user.click(
      Array.from(grp.querySelectorAll("button")).find(
        (b) => b.textContent === "保留",
      )!,
    );
    expect("secret_tok" in (latest as Record<string, unknown>)).toBe(false);
  });
});
