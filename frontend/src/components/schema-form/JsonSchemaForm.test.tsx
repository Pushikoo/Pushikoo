import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import "@/i18n";
import type { JsonSchema } from "@/api/types";
import { JsonSchemaForm } from "./JsonSchemaForm";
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
