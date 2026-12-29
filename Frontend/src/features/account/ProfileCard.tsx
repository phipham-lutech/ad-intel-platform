import { useId } from "react";

import type { ReactNode } from "react";

interface SectionProps {
  title: string;
  children: ReactNode;
}

export function ProfileCard({ title, children }: SectionProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="flex min-w-0 flex-col rounded-panel border border-border bg-surface px-5 pt-4 pb-5"
    >
      <h2 id={titleId} className="text-section">
        {title}
      </h2>
      <div className="mt-4 flex flex-col gap-5">{children}</div>
    </section>
  );
}

export function ProfileBlock({ title, aside, children }: SectionProps & { aside?: ReactNode | undefined }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="min-w-0 border-t border-border pt-5">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={titleId} className="text-body font-semibold">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}
