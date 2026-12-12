import type { UseQueryResult } from "@tanstack/react-query";

export type TableStatus = "ready" | "loading" | "error";

export const tableStatus = (query: Pick<UseQueryResult, "isPending" | "isError">): TableStatus => {
  if (query.isPending) return "loading";
  return query.isError ? "error" : "ready";
};
