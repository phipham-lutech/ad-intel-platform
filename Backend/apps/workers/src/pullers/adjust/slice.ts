import { AdjustPlatformError } from "@adintel/platform-clients";
import { z } from "zod";

import { dateRange, isIsoDay } from "./dates";

export interface SliceRowKey {
  day: string;
  sortKey: string;
}

export interface DaySlice {
  day: string;
  payload: string;
}

const bodySchema = z.looseObject({ rows: z.array(z.unknown()) });

function invalid(note: string): AdjustPlatformError {
  return new AdjustPlatformError("ADJUST_RESPONSE_INVALID", { note });
}

function parseBody(rawBody: string): z.output<typeof bodySchema> {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw invalid("body không phải JSON");
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    throw invalid("thiếu mảng rows");
  }
  return parsed.data;
}

// One Raw Payload per Reporting Date: the pull asks Adjust for a whole range in one call, the writer and the sha dedupe
// work per day. A day Adjust returned nothing for still gets an empty payload, so the day is recorded as pulled. Rows
// keep their original objects and are ordered by key, so the same data always gives the same bytes and sha.
export function sliceReportByDay(
  rawBody: string,
  keys: readonly SliceRowKey[],
  range: { from: string; to: string },
): DaySlice[] {
  const { rows, ...rest } = parseBody(rawBody);
  if (rows.length !== keys.length) {
    throw invalid("số dòng không khớp bản đã parse");
  }
  const byDay = new Map<string, { sortKey: string; row: unknown }[]>();
  rows.forEach((row, index) => {
    const key = keys[index];
    if (key === undefined || !isIsoDay(key.day) || key.day < range.from || key.day > range.to) {
      throw invalid("ngày của dòng nằm ngoài khoảng đã hỏi");
    }
    const entries = byDay.get(key.day) ?? [];
    entries.push({ sortKey: key.sortKey, row });
    byDay.set(key.day, entries);
  });
  return dateRange(range.from, range.to).map((day) => {
    const entries = [...(byDay.get(day) ?? [])].sort((a, b) =>
      a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0,
    );
    return { day, payload: JSON.stringify({ ...rest, rows: entries.map((entry) => entry.row) }) };
  });
}
