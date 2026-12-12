import { useId } from "react";

import type { ReactNode } from "react";

interface GallerySectionProps {
  id: string;
  title: string;
  note?: string | undefined;
  children: ReactNode;
}

export function GallerySectionFrame({ id, title, note, children }: GallerySectionProps) {
  const titleId = useId();
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className="min-w-0 scroll-mt-20 rounded-panel border border-border bg-surface"
    >
      <header className="border-b border-border px-4 py-3">
        <h2 id={titleId} className="text-section">
          {title}
        </h2>
        {note ? <p className="mt-0.5 text-label font-normal text-foreground-muted">{note}</p> : null}
      </header>
      <div className="grid gap-5 p-4">{children}</div>
    </section>
  );
}

export function State({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-label text-foreground-muted">{label}</h3>
      {children}
    </div>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}
