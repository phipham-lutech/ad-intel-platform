import { useId } from "react";

import { cn } from "./cn";

import type { ReactNode } from "react";

interface PanelProps {
  title: string;
  actions?: ReactNode | undefined;
  children: ReactNode;
  bodyClassName?: string | undefined;
  className?: string | undefined;
}

export function Panel({ title, actions, children, bodyClassName, className }: PanelProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className={cn("min-w-0 rounded-panel border border-border bg-surface", className)}
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <h2 id={titleId} className="text-section">
          {title}
        </h2>
        {actions ? <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}
