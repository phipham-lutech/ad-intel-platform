import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { KEY_USAGE_REPOSITORY } from "./key-usage.repository";
import { reportingToday, shiftDate } from "../../analytics/analytics.queries";
import { parseId } from "../../connections/connections.schemas";
import { parseBody } from "../../iam/auth/auth.schemas";
import { dataHealthErrors } from "../data-health.errors";

import type { KeyRecord, KeyUsageRepository } from "./key-usage.repository";

const MAX_DAYS = 90;
const DEFAULT_DAYS = 30;
const WEEK_DAYS = 7;

const requestDaysSchema = z.object({
  days: z.coerce.number().int().min(1).max(MAX_DAYS).default(DEFAULT_DAYS),
});

export interface KeyUsageView {
  id: string;
  type: KeyRecord["type"];
  provider: string;
  label: string | null;
  status: KeyRecord["status"];
  last_error_code: string | null;
  cooldown_until: string | null;
  counted_from: string | null;
  requests_today: number | null;
  requests_yesterday: number | null;
  requests_last_7_days: number | null;
}

export interface KeyRequestDaysView {
  counted_from: string | null;
  days: { date: string; requests: number | null }[];
}

// A wait that is over no longer holds the key back; the gateway only clears the mark on the next call.
function statusOf(key: KeyRecord, now: Date): Pick<KeyUsageView, "status" | "cooldown_until"> {
  if (key.status !== "cooling") return { status: key.status, cooldown_until: null };
  if (key.cooldownUntil === null || key.cooldownUntil <= now) return { status: "active", cooldown_until: null };
  return { status: "cooling", cooldown_until: key.cooldownUntil.toISOString() };
}

@Injectable()
export class KeyUsageService {
  constructor(@Inject(KEY_USAGE_REPOSITORY) private readonly repository: KeyUsageRepository) {}

  async list(): Promise<{ items: KeyUsageView[] }> {
    const now = new Date();
    const today = reportingToday(now);
    const yesterday = shiftDate(today, -1);
    const [keys, counted] = await Promise.all([
      this.repository.listKeys(),
      this.repository.requestsByDay(shiftDate(today, 1 - WEEK_DAYS), today),
    ]);
    const items = keys.map((key): KeyUsageView => {
      const days = counted.filter((row) => row.keyId === key.id);
      const on = (date: string): number | null =>
        this.isCounted(key, date) ? (days.find((row) => row.date === date)?.requests ?? 0) : null;
      return {
        id: key.id,
        type: key.type,
        provider: key.provider,
        label: key.label,
        ...statusOf(key, now),
        last_error_code: key.lastErrorCode,
        counted_from: key.countedFrom,
        requests_today: on(today),
        requests_yesterday: on(yesterday),
        requests_last_7_days: key.countedFrom === null ? null : days.reduce((sum, row) => sum + row.requests, 0),
      };
    });
    return { items };
  }

  // One entry per day up to today. A day before the counting began is null, not zero: nobody knows what was sent.
  async requestDays(id: string, rawQuery: unknown): Promise<KeyRequestDaysView> {
    const keyId = parseId(id, "id");
    const { days } = parseBody(requestDaysSchema, rawQuery);
    const to = reportingToday(new Date());
    const from = shiftDate(to, 1 - days);
    const [keys, counted] = await Promise.all([
      this.repository.listKeys(),
      this.repository.requestsByDay(from, to, keyId),
    ]);
    const key = keys.find((candidate) => candidate.id === keyId);
    if (key === undefined) throw dataHealthErrors.keyNotFound();
    const requests = new Map(counted.map((row) => [row.date, row.requests]));
    return {
      counted_from: key.countedFrom,
      days: Array.from({ length: days }, (_, index) => {
        const date = shiftDate(from, index);
        return { date, requests: this.isCounted(key, date) ? (requests.get(date) ?? 0) : null };
      }),
    };
  }

  private isCounted(key: KeyRecord, date: string): boolean {
    return key.countedFrom !== null && date >= key.countedFrom;
  }
}
