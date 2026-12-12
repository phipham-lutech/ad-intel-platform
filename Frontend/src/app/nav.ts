import { Activity, ChartLine, Image, LayoutDashboard, Lightbulb, Settings } from "lucide-react";

import type { LucideIcon } from "lucide-react";

export type AppPath = "/" | "/campaigns" | "/creatives" | "/insights" | "/health" | "/settings";

export interface NavDefinition {
  key: string;
  to: AppPath;
  icon: LucideIcon;
  labelKey: string;
}

export const MAIN_NAV: readonly NavDefinition[] = [
  { key: "overview", to: "/", icon: LayoutDashboard, labelKey: "nav.overview" },
  { key: "campaigns", to: "/campaigns", icon: ChartLine, labelKey: "nav.campaigns" },
  { key: "creatives", to: "/creatives", icon: Image, labelKey: "nav.creatives" },
  { key: "insights", to: "/insights", icon: Lightbulb, labelKey: "nav.insights" },
  { key: "health", to: "/health", icon: Activity, labelKey: "nav.dataHealth" },
];

export const FOOTER_NAV: readonly NavDefinition[] = [
  { key: "settings", to: "/settings", icon: Settings, labelKey: "nav.settings" },
];

const ALL_NAV = [...MAIN_NAV, ...FOOTER_NAV];

export const toAppPath = (value: string): AppPath => ALL_NAV.find((item) => item.to === value)?.to ?? "/";

export const activeKeyFor = (pathname: string): string => {
  const match = ALL_NAV.find((item) =>
    item.to === "/" ? pathname === "/" : pathname === item.to || pathname.startsWith(`${item.to}/`),
  );
  return match?.key ?? "";
};
