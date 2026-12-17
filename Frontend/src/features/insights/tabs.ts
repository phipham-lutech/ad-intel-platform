export const INSIGHTS_TABS = ["attributes", "pattern", "lift"] as const;

export type InsightsTab = (typeof INSIGHTS_TABS)[number];

export const DEFAULT_INSIGHTS_TAB: InsightsTab = "attributes";

export const parseInsightsTab = (raw: unknown): InsightsTab =>
  INSIGHTS_TABS.find((tab) => tab === raw) ?? DEFAULT_INSIGHTS_TAB;
