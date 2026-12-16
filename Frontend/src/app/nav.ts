import { Activity, ChartLine, Image, LayoutDashboard, Lightbulb, Settings } from "lucide-react";

import type { MenuTone } from "../components/activeNav";
import type { LucideIcon } from "lucide-react";

export type AppPath = "/" | "/campaigns" | "/creatives" | "/insights" | "/health" | "/settings";

export interface NavDefinition {
  key: string;
  to: AppPath;
  icon: LucideIcon;
  tone: MenuTone;
  labelKey: string;
}

export interface NavGroupDefinition {
  key: string;
  labelKey: string;
  items: readonly NavDefinition[];
}

export const NAV_GROUPS: readonly NavGroupDefinition[] = [
  {
    key: "analyze",
    labelKey: "nav.groups.analyze",
    items: [
      { key: "overview", to: "/", icon: LayoutDashboard, tone: "violet", labelKey: "nav.overview" },
      { key: "campaigns", to: "/campaigns", icon: ChartLine, tone: "sky", labelKey: "nav.campaigns" },
      { key: "creatives", to: "/creatives", icon: Image, tone: "pink", labelKey: "nav.creatives" },
      { key: "insights", to: "/insights", icon: Lightbulb, tone: "amber", labelKey: "nav.insights" },
    ],
  },
  {
    key: "data",
    labelKey: "nav.groups.data",
    items: [{ key: "health", to: "/health", icon: Activity, tone: "emerald", labelKey: "nav.dataHealth" }],
  },
  {
    key: "system",
    labelKey: "nav.groups.system",
    items: [{ key: "settings", to: "/settings", icon: Settings, tone: "slate", labelKey: "nav.settings" }],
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
