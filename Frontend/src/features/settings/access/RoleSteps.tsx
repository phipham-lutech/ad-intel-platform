import { cn } from "../../../components/cn";

import type { Schemas } from "../../../api/client";

type RoleLevel = Schemas["Role"]["level"];

const RUNGS: Record<RoleLevel, number> = { member: 1, leader: 2, branch: 3, system: 4 };
const HEIGHTS = ["h-[5px]", "h-2", "h-[11px]", "h-3.5"] as const;

interface RoleStepsProps {
  name: string;
  level: RoleLevel;
  className?: string | undefined;
}

// One bar per management level, so rank reads at a glance next to the role's name.
export function RoleSteps({ name, level, className }: RoleStepsProps) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2 font-semibold", className)}>
      <span aria-hidden="true" className="flex h-3.5 shrink-0 items-end gap-0.5">
        {HEIGHTS.map((height, index) => (
          <span
            key={height}
            className={cn("w-1 rounded-[1px]", height, index < RUNGS[level] ? "bg-primary" : "bg-mark-off")}
          />
        ))}
      </span>
      <span className="truncate">{name}</span>
    </span>
  );
}
