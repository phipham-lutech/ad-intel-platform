import { cn } from "./cn";

import type { ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  meta?: readonly ReactNode[] | undefined;
  breadcrumb?: ReactNode | undefined;
  actions?: ReactNode | undefined;
  className?: string | undefined;
}

// Every item carries the line on its left; the row starts one gap too far left, so the line of whichever item begins a
// row is cut off.
const META_ITEM = cn(
  "relative inline-flex items-center gap-1.5 pl-3",
  "before:absolute before:top-1/2 before:left-0 before:h-3 before:w-px before:-translate-y-1/2 before:bg-border-strong",
);

// The header grows with its meta line, and whatever sticks under it needs its real height.
const publishHeight = (header: HTMLDivElement | null): (() => void) | undefined => {
  const main = header?.closest("main");
  if (!header || !main) return undefined;
  const publish = () => {
    main.style.setProperty("--page-header-height", `${String(header.offsetHeight)}px`);
  };
  publish();
  const observer = new ResizeObserver(publish);
  observer.observe(header);
  return () => {
    observer.disconnect();
    main.style.removeProperty("--page-header-height");
  };
};

export function PageHeader({ title, meta = [], breadcrumb, actions, className }: PageHeaderProps) {
  const items = meta.filter((item) => item !== null && item !== undefined && item !== false);
  return (
    <div
      ref={publishHeight}
      className={cn(
        "-mx-4 flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-3",
        "lg:sticky lg:top-0 lg:z-20 lg:-mx-7 lg:min-h-[var(--header-height)] lg:px-7",
        className,
      )}
    >
      <div className="min-w-0 flex-1 basis-60">
        {breadcrumb ? <div className="mb-0.5 text-label font-normal text-foreground-muted">{breadcrumb}</div> : null}
        <h1 title={title} className="truncate text-page text-foreground max-lg:text-[20px] max-lg:leading-7">
          {title}
        </h1>
        {items.length > 0 ? (
          <div className="mt-1 overflow-x-clip text-table font-normal text-foreground-muted">
            <div className="-ml-3 flex flex-wrap items-center gap-x-3 gap-y-1">
              {items.map((item, index) => (
                <span key={index} data-meta="" className={META_ITEM}>
                  {item}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
