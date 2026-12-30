import { useId } from "react";

import { cn } from "./cn";

import type { ReactNode } from "react";

interface PanelProps {
  id?: string | undefined;
  title: string;
  headingLevel?: 2 | 3 | 4 | undefined;
  badge?: ReactNode | undefined;
  actions?: ReactNode | undefined;
  children: ReactNode;
  bodyClassName?: string | undefined;
  className?: string | undefined;
}

export function Panel({ id, title, headingLevel = 2, badge, actions, children, bodyClassName, className }: PanelProps) {
  const Heading = `h${String(headingLevel)}` as "h2" | "h3" | "h4";
  const titleId = useId();
  return (
    <section id={id} aria-labelledby={titleId} className={cn("min-w-0", className)}>
      <header className="mb-3 flex min-h-control flex-wrap items-center gap-x-3 gap-y-2">
        <Heading id={titleId} className="text-section">
          {title}
        </Heading>
        {badge}
        {actions ? <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
