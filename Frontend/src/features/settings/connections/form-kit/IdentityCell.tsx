import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface IdentityCellProps {
  icon: LucideIcon;
  name: string;
  detail: ReactNode;
  note?: ReactNode;
}

// What a row is about: a mark for its kind, its name, and the few facts that tell two similar rows apart.
export function IdentityCell({ icon: Icon, name, detail, note }: IdentityCellProps) {
  return (
    <span className="flex min-w-0 items-center gap-3 py-2.5">
      <span
        aria-hidden="true"
        className="grid size-10 shrink-0 place-items-center rounded-control bg-primary-soft text-primary"
      >
        <Icon strokeWidth={1.75} className="size-5" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span title={name} className="truncate font-semibold">
          {name}
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-label font-normal text-foreground-muted">
          {detail}
        </span>
        {note === undefined ? null : (
          <span className="truncate text-label font-normal text-foreground-muted">{note}</span>
        )}
      </span>
    </span>
  );
}
