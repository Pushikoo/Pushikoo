import cronstrue from "cronstrue/i18n";

export type CronFieldCount = 5 | 6 | 7;

export type CronFieldName =
  | "second"
  | "minute"
  | "hour"
  | "dayOfMonth"
  | "month"
  | "dayOfWeek"
  | "year";

export interface ParsedCron {
  valid: boolean;
  fieldCount: number;
  fields?: {
    second: string;
    minute: string;
    hour: string;
    dayOfMonth: string;
    month: string;
    dayOfWeek: string;
    year: string;
  };
  sets?: {
    second: Set<number>;
    minute: Set<number>;
    hour: Set<number>;
    dayOfMonth: Set<number>;
    month: Set<number>;
    dayOfWeek: Set<number>; // 0=Sun..6=Sat
    year: Set<number> | null; // null = any year
  };
  error?: {
    code: "empty" | "field_count" | "invalid_field";
    field?: CronFieldName;
    index?: number;
    value?: string;
    count?: number;
  };
}

interface FieldRange {
  min: number;
  max: number;
  isDow?: boolean;
}

const RANGES: Record<CronFieldName, FieldRange> = {
  second: { min: 0, max: 59 },
  minute: { min: 0, max: 59 },
  hour: { min: 0, max: 23 },
  dayOfMonth: { min: 1, max: 31 },
  month: { min: 1, max: 12 },
  dayOfWeek: { min: 0, max: 7, isDow: true },
  year: { min: 1970, max: 2199 },
};

function parseFieldValues(
  raw: string,
  range: FieldRange,
  allowQuestion = false,
): Set<number> | null {
  const token = raw.trim();
  if (!token) return null;
  if (allowQuestion && token === "?") {
    const all = new Set<number>();
    for (let i = range.min; i <= range.max; i++) {
      all.add(range.isDow && i === 7 ? 0 : i);
    }
    return all;
  }

  const out = new Set<number>();
  const segments = token.split(",");

  for (const seg of segments) {
    if (!seg) return null;
    const stepParts = seg.split("/");
    if (stepParts.length > 2) return null;

    const base = stepParts[0]!;
    const stepStr = stepParts[1];
    let step = 1;
    if (stepStr !== undefined) {
      if (!/^\d+$/.test(stepStr)) return null;
      step = Number(stepStr);
      if (step < 1) return null;
    }

    let start: number;
    let end: number;

    if (base === "*") {
      start = range.min;
      end = range.max;
    } else if (base.includes("-")) {
      const rangeParts = base.split("-");
      if (
        rangeParts.length !== 2 ||
        !/^\d+$/.test(rangeParts[0]!) ||
        !/^\d+$/.test(rangeParts[1]!)
      ) {
        return null;
      }
      start = Number(rangeParts[0]);
      end = Number(rangeParts[1]);
      if (start < range.min || end > range.max || start > end) return null;
    } else {
      if (!/^\d+$/.test(base)) return null;
      const single = Number(base);
      if (single < range.min || single > range.max) return null;
      start = single;
      end = stepStr !== undefined ? range.max : single;
    }

    for (let v = start; v <= end; v += step) {
      out.add(range.isDow && v === 7 ? 0 : v);
    }
  }

  return out.size > 0 ? out : null;
}

/**
 * Parses a cron expression strictly compatible with Pushikoo's 5/6/7-field syntax:
 * - 5 fields: min hour dom month dow
 * - 6 fields: sec min hour dom month dow
 * - 7 fields: sec min hour dom month dow year
 */
export function parseCronExpression(expression: string): ParsedCron {
  const trimmed = expression.trim();
  if (!trimmed) {
    return { valid: false, fieldCount: 0, error: { code: "empty" } };
  }

  const parts = trimmed.split(/\s+/);
  if (parts.length !== 5 && parts.length !== 6 && parts.length !== 7) {
    return {
      valid: false,
      fieldCount: parts.length,
      error: { code: "field_count", count: parts.length },
    };
  }

  const isExtended = parts.length >= 6;
  const second = isExtended ? parts[0]! : "0";
  const minute = isExtended ? parts[1]! : parts[0]!;
  const hour = isExtended ? parts[2]! : parts[1]!;
  const dayOfMonth = isExtended ? parts[3]! : parts[2]!;
  const month = isExtended ? parts[4]! : parts[3]!;
  const dayOfWeek = isExtended ? parts[5]! : parts[4]!;
  const year = parts.length === 7 ? parts[6]! : "*";

  const orderedChecks: {
    name: CronFieldName;
    raw: string;
    index: number;
    allowQ?: boolean;
  }[] = [];

  let idx = 1;
  if (isExtended) {
    orderedChecks.push({ name: "second", raw: second, index: idx++ });
  }
  orderedChecks.push(
    { name: "minute", raw: minute, index: idx++ },
    { name: "hour", raw: hour, index: idx++ },
    { name: "dayOfMonth", raw: dayOfMonth, index: idx++, allowQ: true },
    { name: "month", raw: month, index: idx++ },
    { name: "dayOfWeek", raw: dayOfWeek, index: idx++, allowQ: true },
  );
  if (parts.length === 7) {
    orderedChecks.push({ name: "year", raw: year, index: idx++ });
  }

  const sets: Record<CronFieldName, Set<number>> = {
    second: new Set([0]),
    minute: new Set(),
    hour: new Set(),
    dayOfMonth: new Set(),
    month: new Set(),
    dayOfWeek: new Set(),
    year: new Set(),
  };

  for (const check of orderedChecks) {
    // Require 4-digit years for non-wildcard 7th field
    if (check.name === "year" && check.raw !== "*") {
      const nums = check.raw.match(/\d+/g) ?? [];
      if (nums.some((n) => n.length !== 4)) {
        return {
          valid: false,
          fieldCount: parts.length,
          error: {
            code: "invalid_field",
            field: check.name,
            index: check.index,
            value: check.raw,
          },
        };
      }
    }

    const parsed = parseFieldValues(
      check.raw,
      RANGES[check.name],
      check.allowQ,
    );
    if (!parsed) {
      return {
        valid: false,
        fieldCount: parts.length,
        error: {
          code: "invalid_field",
          field: check.name,
          index: check.index,
          value: check.raw,
        },
      };
    }
    sets[check.name] = parsed;
  }

  return {
    valid: true,
    fieldCount: parts.length,
    fields: { second, minute, hour, dayOfMonth, month, dayOfWeek, year },
    sets: {
      second: sets.second,
      minute: sets.minute,
      hour: sets.hour,
      dayOfMonth: sets.dayOfMonth,
      month: sets.month,
      dayOfWeek: sets.dayOfWeek,
      year: year === "*" ? null : sets.year,
    },
  };
}

export function describeCron(expression: string, locale: string): string {
  const parsed = parseCronExpression(expression);
  if (!parsed.valid || !parsed.fields) return "";

  const cronLocale = locale.startsWith("zh")
    ? "zh_CN"
    : locale.startsWith("ja")
      ? "ja"
      : "en";
  try {
    return cronstrue.toString(expression.trim(), {
      locale: cronLocale,
      use24HourTimeFormat: true,
      verbose: false,
    });
  } catch {
    return "";
  }
}

interface TzParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: number;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function getPartsInTimeZone(date: Date, formatter: Intl.DateTimeFormat): TzParts {
  const parts = formatter.formatToParts(date);
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let weekday = "Sun";

  for (const p of parts) {
    if (p.type === "year") year = Number(p.value);
    else if (p.type === "month") month = Number(p.value);
    else if (p.type === "day") day = Number(p.value);
    else if (p.type === "hour") hour = Number(p.value) % 24;
    else if (p.type === "minute") minute = Number(p.value);
    else if (p.type === "second") second = Number(p.value);
    else if (p.type === "weekday") weekday = p.value;
  }

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dayOfWeek: WEEKDAY_MAP[weekday] ?? 0,
  };
}

/**
 * Computes the next `count` execution times in `timeZone` starting strictly after `fromDate`.
 */
export function getNextCronRuns(
  expression: string,
  count = 5,
  timeZone = "Asia/Shanghai",
  fromDate = new Date(),
): Date[] {
  const parsed = parseCronExpression(expression);
  if (!parsed.valid || !parsed.sets) return [];

  const { sets } = parsed;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      weekday: "short",
      hour12: false,
    });
  } catch {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      weekday: "short",
      hour12: false,
    });
  }

  const results: Date[] = [];
  // Align to next whole second
  let cursorMs = Math.floor(fromDate.getTime() / 1000) * 1000 + 1000;
  const maxMs = fromDate.getTime() + 5 * 366 * 86_400_000; // cap search at 5 years
  const hasSpecificSecond = sets.second.size < 60;
  let safety = 0;

  while (results.length < count && cursorMs <= maxMs && safety < 200_000) {
    safety++;
    const p = getPartsInTimeZone(new Date(cursorMs), formatter);

    if (sets.year && !sets.year.has(p.year)) {
      const nextYear = [...sets.year].sort((a, b) => a - b).find((y) => y > p.year);
      if (nextYear === undefined) break;
      // Jump close to Jan 1 of nextYear (subtract 1 day buffer for TZ offset)
      const jumpMs = Date.UTC(nextYear, 0, 1, 0, 0, 0) - 86_400_000;
      cursorMs = Math.max(cursorMs + 86_400_000, jumpMs);
      continue;
    }

    if (!sets.month.has(p.month)) {
      // Jump forward by 1 day (minus seconds/minutes to align)
      const remainingSec = (23 - p.hour) * 3600 + (59 - p.minute) * 60 + (60 - p.second);
      cursorMs += Math.max(1000, remainingSec * 1000);
      continue;
    }

    if (!sets.dayOfMonth.has(p.day) || !sets.dayOfWeek.has(p.dayOfWeek)) {
      const remainingSec = (23 - p.hour) * 3600 + (59 - p.minute) * 60 + (60 - p.second);
      cursorMs += Math.max(1000, remainingSec * 1000);
      continue;
    }

    if (!sets.hour.has(p.hour)) {
      const remainingSec = (59 - p.minute) * 60 + (60 - p.second);
      cursorMs += Math.max(1000, remainingSec * 1000);
      continue;
    }

    if (!sets.minute.has(p.minute)) {
      const remainingSec = 60 - p.second;
      cursorMs += Math.max(1000, remainingSec * 1000);
      continue;
    }

    if (!sets.second.has(p.second)) {
      cursorMs += 1000;
      continue;
    }

    results.push(new Date(cursorMs));
    cursorMs += hasSpecificSecond ? 1000 : 60_000;
  }

  return results;
}
