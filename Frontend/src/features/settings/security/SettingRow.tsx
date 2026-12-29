import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface SettingRowProps {
  icon: LucideIcon;
  title: ReactNode;
  hint: ReactNode;
  hintId?: string | undefined;
  children?: ReactNode;
}

// One setting per line: what it does on the left, its control on the right.
export function SettingRow({ icon: Icon, title, hint, hintId, children }: SettingRowProps) {
  return (
    <li className="flex min-h-16 flex-wrap items-center gap-x-5 gap-y-2 px-3 py-3">
      <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-control bg-primary-soft text-primary"
        >
          <Icon strokeWidth={1.75} className="size-5" />
        </span>
        <div className="min-w-0">
          <div className="text-body font-semibold">{title}</div>
          <div id={hintId} className="mt-0.5 text-table font-normal text-foreground-muted">
            {hint}
          </div>
        </div>
      </div>
      {children}
    </li>
  );
}
