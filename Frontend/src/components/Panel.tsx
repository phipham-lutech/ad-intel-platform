import { useId } from "react";

import { cn } from "./cn";

import type { ReactNode } from "react";

interface PanelProps {
  id?: string | undefined;
  title: string;
  headingLevel?: 2 | 3 | 4 | undefined;
  actions?: ReactNode | undefined;
  children: ReactNode;
  bodyClassName?: string | undefined;
  className?: string | undefined;
}

export function Panel({ id, title, headingLevel = 2, actions, children, bodyClassName, className }: PanelProps) {
  const Heading = `h${String(headingLevel)}` as "h2" | "h3" | "h4";
  const titleId = useId();
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className={cn("min-w-0 rounded-panel border border-border bg-surface", className)}
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <Heading id={titleId} className="text-section">
          {title}
        </Heading>
        {actions ? <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}
