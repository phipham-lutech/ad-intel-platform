import type { Schemas } from "../../api/client";

export type MetricState = { kind: "pending" } | { kind: "null" } | { kind: "value"; value: string };

export const NULL_TEXT = "N/A";

export const metricState = (metric: Schemas["Metric"]): MetricState => {
  if (metric.pending) return { kind: "pending" };
  if (metric.value === null) return { kind: "null" };
  return { kind: "value", value: metric.value };
};

export const formatMetric = (metric: Schemas["Metric"], format: (value: string) => string): string | null => {
  const state = metricState(metric);
  if (state.kind === "pending") return null;
  return state.kind === "null" ? NULL_TEXT : format(state.value);
};
