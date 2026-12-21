import { describe, expect, it } from "vitest";
import zh from "./locales/zh.json";
import en from "./locales/en.json";
import ja from "./locales/ja.json";

function flattenKeys(
  obj: Record<string, unknown>,
  prefix = "",
): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...flattenKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe("i18n locale bundles", () => {
  const zhKeys = flattenKeys(zh);
  const enKeys = flattenKeys(en);
  const jaKeys = flattenKeys(ja);

  it("zh, en, and ja have identical key sets", () => {
    expect(enKeys).toEqual(zhKeys);
    expect(jaKeys).toEqual(zhKeys);
  });

  it("has no empty translation strings in any locale", () => {
    for (const [name, bundle] of [
      ["zh", zh],
      ["en", en],
      ["ja", ja],
    ] as const) {
      const empties = flattenKeys(bundle).filter((key) => {
        const val = key
          .split(".")
          .reduce<unknown>(
            (acc, part) => (acc as Record<string, unknown>)[part],
            bundle,
          );
        return typeof val !== "string" || val.trim().length === 0;
      });
      expect(empties, `${name} contains empty strings`).toEqual([]);
    }
  });
});
