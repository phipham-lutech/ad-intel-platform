import { z } from "zod";

import { AdjustPlatformError } from "./errors";

export type AdjustAppOs = "android" | "ios";

export interface AdjustAppStore {
  readonly os: AdjustAppOs;
  // A Google Play package or an App Store number, as the store knows the app.
  readonly storeId: string;
  readonly bundleId: string | null;
}

export interface AdjustAppListing {
  readonly appToken: string;
  readonly name: string;
  readonly stores: readonly AdjustAppStore[];
}

const bodySchema = z.object({ apps: z.array(z.unknown()) });

const appSchema = z.object({
  id: z.string().min(1),
  name: z.string().catch(""),
  stores: z.record(z.string(), z.unknown()).catch({}),
});

// Adjust lists every store type for every app; the ones nobody set up carry `configured: false` and a placeholder id.
const storeSchema = z.object({
  configured: z.literal(true),
  platform: z.enum(["android", "ios"]),
  store_id: z.string().min(1),
  bundle_id: z.string().nullish(),
});

function storesOf(stores: Readonly<Record<string, unknown>>): AdjustAppStore[] {
  return Object.values(stores).flatMap((raw) => {
    const parsed = storeSchema.safeParse(raw);
    if (!parsed.success) return [];
    const bundleId = parsed.data.bundle_id ?? "";
    return [{ os: parsed.data.platform, storeId: parsed.data.store_id, bundleId: bundleId === "" ? null : bundleId }];
  });
}

// The `apps` list of filters_data (SPK-002, checked against a real account on 2026-12-14): `id` is the app token.
export function parseAdjustApps(body: unknown): AdjustAppListing[] {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) throw new AdjustPlatformError("ADJUST_RESPONSE_INVALID", { note: "thiếu mảng apps" });
  return parsed.data.apps.flatMap((raw) => {
    const app = appSchema.safeParse(raw);
    if (!app.success) return [];
    return [{ appToken: app.data.id, name: app.data.name, stores: storesOf(app.data.stores) }];
  });
}
