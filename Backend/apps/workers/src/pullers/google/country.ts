import { z } from "zod";

import { DeliveryRowError, GoogleRequestError } from "./errors";
import { inFixedOrder, type KeyedRow } from "./ordering";

import type { ZoneClock } from "./reporting-window";

const countryRowSchema = z.looseObject({
  campaign: z.looseObject({ id: z.coerce.string() }),
  userLocationView: z.looseObject({
    countryCriterionId: z.coerce.string().regex(/^\d+$/).optional(),
    targetingLocation: z.boolean().optional(),
  }),
  segments: z.looseObject({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
});

const constantSchema = z.looseObject({
  geoTargetConstant: z.looseObject({ id: z.coerce.string(), countryCode: z.string().optional() }),
});

export interface CountryRows {
  rows: unknown[];
  criterionIds: string[];
}

// The rows of the day in one fixed order (the same data must hash to the same SHA-256) and the countries they name.
export function selectCountryRows(found: readonly unknown[], reportingDate: string): CountryRows {
  const kept: KeyedRow[] = [];
  const criterionIds = new Set<string>();
  found.forEach((row, index) => {
    const parsed = countryRowSchema.safeParse(row);
    if (!parsed.success) {
      throw new DeliveryRowError(index);
    }
    const { campaign, segments, userLocationView } = parsed.data;
    if (segments.date !== reportingDate) {
      return;
    }
    const criterionId = userLocationView.countryCriterionId;
    if (criterionId !== undefined) {
      criterionIds.add(criterionId);
    }
    kept.push({
      row,
      sortKey: [campaign.id, criterionId ?? "", String(userLocationView.targetingLocation ?? false)].join("|"),
    });
  });
  return { rows: inFixedOrder(kept).map((entry) => entry.row), criterionIds: [...criterionIds].sort() };
}

// Google names a country by a criterion id (2410), not by its code (KR). The names never change, so each id is asked
// for once per process and most pulls cost no extra request.
export class CountryNames {
  private readonly known = new Map<string, string>();

  async of(
    criterionIds: readonly string[],
    ask: (unknown: readonly string[]) => Promise<readonly unknown[]>,
  ): Promise<Record<string, string>> {
    const unknown = criterionIds.filter((id) => !this.known.has(id));
    if (unknown.length > 0) {
      for (const row of await ask(unknown)) {
        const parsed = constantSchema.safeParse(row);
        if (!parsed.success) {
          throw new GoogleRequestError("bad_response", null);
        }
        const { id, countryCode } = parsed.data.geoTargetConstant;
        if (countryCode !== undefined) {
          this.known.set(id, countryCode);
        }
      }
    }
    return Object.fromEntries(
      criterionIds.flatMap((id) => {
        const code = this.known.get(id);
        return code === undefined ? [] : [[id, code] as const];
      }),
    );
  }
}

// `results` as Google sent them, plus the country code of every criterion id in them; data-core puts a row whose id has
// no code on the unknown country.
export function countryPayload(
  rows: readonly unknown[],
  countries: Readonly<Record<string, string>>,
  reportingDate: string,
  zone: ZoneClock,
): string {
  return JSON.stringify({
    results: rows,
    countries,
    pull: { reporting_date: reportingDate, granularity: "daily", hours: [], time_zone: zone.timeZone },
  });
}
