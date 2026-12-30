import { cn } from "./cn";

import type { ReactNode } from "react";

export function CountBadge({ tone = "neutral", children }: { tone?: "neutral" | "warning"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center rounded-badge px-2 text-label tabular-nums",
        tone === "warning" ? "bg-warning-soft text-warning" : "bg-neutral-badge text-neutral-badge-fg",
      )}
    >
      {children}
    </span>
  );
}
