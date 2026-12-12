import { cn } from "./cn";

import type { HTMLAttributes } from "react";

export function Skeleton({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("rounded-badge bg-surface-muted motion-safe:animate-pulse", className)}
      {...rest}
    />
  );
}
