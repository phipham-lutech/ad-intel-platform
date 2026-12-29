import { Activity, ChartLine, Image, LayoutDashboard, Lightbulb, Settings } from "lucide-react";

import { SETTINGS_SECTIONS } from "../features/settings/connections/form-kit/sections";

import type { MenuTone } from "../components/activeNav";
import type { PermissionKey } from "./permissions";
import type { LucideIcon } from "lucide-react";

export type AppPath = "/" | "/campaigns" | "/creatives" | "/insights" | "/health" | "/settings";

export interface NavDefinition {
  key: string;
  to: AppPath;
  icon: LucideIcon;
  tone: MenuTone;
  labelKey: string;
  // Any one of these opens the page.
  permissions: readonly PermissionKey[];
}

export interface NavGroupDefinition {
  key: string;
  labelKey: string;
  items: readonly NavDefinition[];
}

const SETTINGS_PERMISSIONS = SETTINGS_SECTIONS.map((section) => section.permission);

export const NAV_GROUPS: readonly NavGroupDefinition[] = [
  {
    key: "analyze",
    labelKey: "nav.groups.analyze",
    items: [
      {
        key: "overview",
        to: "/",
        icon: LayoutDashboard,
        tone: "violet",
        labelKey: "nav.overview",
        permissions: ["overview.view"],
      },
      {
        key: "campaigns",
        to: "/campaigns",
        icon: ChartLine,
        tone: "sky",
        labelKey: "nav.campaigns",
        permissions: ["campaigns.view"],
      },
      {
        key: "creatives",
        to: "/creatives",
        icon: Image,
        tone: "pink",
        labelKey: "nav.creatives",
        permissions: ["creatives.view"],
      },
      {
        key: "insights",
        to: "/insights",
        icon: Lightbulb,
        tone: "amber",
        labelKey: "nav.insights",
        permissions: ["insights.view"],
      },
    ],
  },
  {
    key: "data",
    labelKey: "nav.groups.data",
    items: [
      {
        key: "health",
        to: "/health",
        icon: Activity,
        tone: "emerald",
        labelKey: "nav.dataHealth",
        permissions: ["data_health.view"],
      },
    ],
  },
  {
    key: "system",
    labelKey: "nav.groups.system",
    items: [
      {
        key: "settings",
        to: "/settings",
        icon: Settings,
        tone: "slate",
        labelKey: "nav.settings",
        permissions: SETTINGS_PERMISSIONS,
      },
    ],
  },
];

const ALL_NAV = NAV_GROUPS.flatMap((group) => group.items);

export const toAppPath = (value: string): AppPath => ALL_NAV.find((item) => item.to === value)?.to ?? "/";

export const activeKeyFor = (pathname: string): string => {
  const match = ALL_NAV.find((item) =>
    item.to === "/" ? pathname === "/" : pathname === item.to || pathname.startsWith(`${item.to}/`),
  );
  return match?.key ?? "";
};

type CanAny = (keys: readonly PermissionKey[]) => boolean;

export const visibleGroups = (canAny: CanAny): NavGroupDefinition[] =>
  NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => canAny(item.permissions)) })).filter(
    (group) => group.items.length > 0,
  );

const isWithin = (pathname: string, base: string): boolean => pathname === base || pathname.startsWith(`${base}/`);

// Pages outside the menu, such as the profile, are open to every signed-in User.
export const permissionsFor = (pathname: string): readonly PermissionKey[] | null => {
  const section = SETTINGS_SECTIONS.find((item) => isWithin(pathname, item.to));
  if (section !== undefined) return [section.permission];
  return ALL_NAV.find((item) => item.key === activeKeyFor(pathname))?.permissions ?? null;
};
