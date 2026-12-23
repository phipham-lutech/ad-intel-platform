import { AdjustPlatformError } from "@adintel/platform-clients";
import { z } from "zod";

import { dateRange, isIsoDay } from "./dates";

export interface SliceRowKey {
  appToken: string;
  day: string;
  sortKey: string;
}

export interface DaySlice {
  appToken: string;
  day: string;
  payload: string;
}

const bodySchema = z.looseObject({ rows: z.array(z.unknown()) });

// Top-level keys copied into every day. Anything else, `totals` above all, sums the whole requested range: it moves
// whenever any day of the range moves and would change the sha of days whose own rows did not change.
const DAY_INDEPENDENT_KEYS = ["warnings"] as const;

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

// One Raw Payload per app and Reporting Date: the pull asks Adjust for a group of apps over a whole range in one call,
// while the writer and the sha dedupe work per app (the account) and per day. An app and day Adjust returned nothing
// for still gets an empty payload, so the day is recorded as pulled. Rows keep their original objects and are ordered
// by key, so the same data always gives the same bytes and sha, whichever group the app was read in.
export function sliceReport(
  rawBody: string,
  keys: readonly SliceRowKey[],
  scope: { appTokens: readonly string[]; from: string; to: string },
): DaySlice[] {
  const body = parseBody(rawBody);
  const rows = body.rows;
  const kept: Record<string, unknown> = {};
  for (const name of DAY_INDEPENDENT_KEYS) {
    if (name in body) {
      kept[name] = body[name];
    }
  }
  if (rows.length !== keys.length) {
    throw invalid("số dòng không khớp bản đã parse");
  }
  const asked = new Set(scope.appTokens);
  const byAppDay = new Map<string, { sortKey: string; row: unknown }[]>();
  rows.forEach((row, index) => {
    const key = keys[index];
    if (key === undefined || !isIsoDay(key.day) || key.day < scope.from || key.day > scope.to) {
      throw invalid("ngày của dòng nằm ngoài khoảng đã hỏi");
    }
    if (!asked.has(key.appToken)) {
      throw invalid("app token của dòng không nằm trong nhóm đã hỏi");
    }
    const id = `${key.appToken}|${key.day}`;
    const entries = byAppDay.get(id) ?? [];
    entries.push({ sortKey: key.sortKey, row });
    byAppDay.set(id, entries);
  });
  const days = dateRange(scope.from, scope.to);
  return scope.appTokens.flatMap((appToken) =>
    days.map((day) => {
      const entries = [...(byAppDay.get(`${appToken}|${day}`) ?? [])].sort((a, b) =>
        a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0,
      );
      return { appToken, day, payload: JSON.stringify({ ...kept, rows: entries.map((entry) => entry.row) }) };
    }),
  );
}
