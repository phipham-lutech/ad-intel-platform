import { http, HttpResponse } from "msw";

import type { Schemas } from "../../api/client";
import type { HttpHandler } from "msw";

const DAY_MS = 86_400_000;
const REPORTING_OFFSET_MS = 7 * 3_600_000;

interface MockKey {
  key: Pick<Schemas["KeyUsage"], "id" | "type" | "provider" | "label" | "status" | "last_error_code">;
  coolingMinutes?: number;
  // Days since the counting began, or null for a key that was never counted.
  countedDays: number | null;
  perDay: number;
}

const idOf = (n: number): string => `4e1f0000-0000-4000-8000-00000000000${String(n)}`;

const KEYS: readonly MockKey[] = [
  {
    key: {
      id: idOf(1),
      type: "platform",
      provider: "meta",
      label: "Meta System User",
      status: "active",
      last_error_code: null,
    },
    countedDays: 60,
    perDay: 1840,
  },
  {
    key: {
      id: idOf(2),
      type: "platform",
      provider: "google",
      label: "Google Ads MCC",
      status: "error",
      last_error_code: "SECRET_UNREADABLE",
    },
    countedDays: 3,
    perDay: 420,
  },
  {
    key: {
      id: idOf(3),
      type: "platform",
      provider: "tiktok",
      label: "TikTok Business",
      status: "active",
      last_error_code: null,
    },
    countedDays: 60,
    perDay: 960,
  },
  {
    key: { id: idOf(4), type: "platform", provider: "adjust", label: null, status: "disabled", last_error_code: null },
    countedDays: null,
    perDay: 0,
  },
  {
    key: {
      id: idOf(5),
      type: "ai",
      provider: "gemini",
      label: "Gemini 01",
      status: "cooling",
      last_error_code: "quota_minute",
    },
    coolingMinutes: 12,
    countedDays: 200,
    perDay: 310,
  },
];

const dateAt = (now: number, daysAgo: number): string =>
  new Date(now + REPORTING_OFFSET_MS - daysAgo * DAY_MS).toISOString().slice(0, 10);

const requestsOn = ({ countedDays, perDay }: MockKey, daysAgo: number): number | null => {
  if (countedDays === null || daysAgo > countedDays) return null;
  const wave = 1 + 0.35 * Math.sin(daysAgo * 0.9);
  return Math.round(perDay * wave * (daysAgo === 0 ? 0.4 : 1));
};

const weekOf = (mock: MockKey): number | null =>
  mock.countedDays === null
    ? null
    : Array.from({ length: 7 }, (_, daysAgo) => requestsOn(mock, daysAgo) ?? 0).reduce((sum, value) => sum + value, 0);

const usageAt = (mock: MockKey, now: number): Schemas["KeyUsage"] => ({
  ...mock.key,
  cooldown_until: mock.coolingMinutes === undefined ? null : new Date(now + mock.coolingMinutes * 60_000).toISOString(),
  counted_from: mock.countedDays === null ? null : dateAt(now, mock.countedDays),
  requests_today: requestsOn(mock, 0),
  requests_yesterday: requestsOn(mock, 1),
  requests_last_7_days: weekOf(mock),
});

export const createKeyUsageHandlers = (root: string): HttpHandler[] => [
  http.get(`${root}/data-health/keys`, () =>
    HttpResponse.json({ items: KEYS.map((mock) => usageAt(mock, Date.now())) }),
  ),
  http.get(`${root}/data-health/keys/:id/requests`, ({ params, request }) => {
    const mock = KEYS.find(({ key }) => key.id === params["id"]);
    if (!mock) return HttpResponse.json({ code: "KEY_NOT_FOUND", params: {} }, { status: 404 });
    const count = Number(new URL(request.url).searchParams.get("days") ?? 30);
    const now = Date.now();
    return HttpResponse.json({
      counted_from: usageAt(mock, now).counted_from,
      days: Array.from({ length: count }, (_, index) => count - 1 - index).map((daysAgo) => ({
        date: dateAt(now, daysAgo),
        requests: requestsOn(mock, daysAgo),
      })),
    });
  }),
];
