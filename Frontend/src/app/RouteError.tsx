import { useQueryClient } from "@tanstack/react-query";

import { ErrorState } from "../components/ErrorState";

import type { ErrorComponentProps } from "@tanstack/react-router";

// A page that throws while rendering becomes this panel inside the layout, so navigation and filters stay usable.
// Retry waits for the refetch before re-rendering: the same answer would throw again.
export function RouteError({ reset }: ErrorComponentProps) {
  const queryClient = useQueryClient();
  const retry = (): void => {
    void queryClient.invalidateQueries().finally(reset);
  };
  return (
    <div className="rounded-panel border border-border bg-surface">
      <ErrorState onRetry={retry} />
    </div>
  );
}
