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
