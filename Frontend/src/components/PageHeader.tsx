import { Fragment } from "react";

import { cn } from "./cn";

import type { ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  meta?: readonly ReactNode[] | undefined;
  breadcrumb?: ReactNode | undefined;
  actions?: ReactNode | undefined;
  className?: string | undefined;
}

export function PageHeader({ title, meta, breadcrumb, actions, className }: PageHeaderProps) {
  return (
    <div className={cn("flex flex-wrap items-end gap-3", className)}>
      <div className="min-w-0 max-w-full">
        {breadcrumb ? <div className="mb-1 text-label font-normal text-foreground-muted">{breadcrumb}</div> : null}
        <h1 title={title} className="truncate text-page text-foreground">
          {title}
        </h1>
        {meta && meta.length > 0 ? (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-label font-normal text-foreground-muted">
            {meta.map((item, index) => (
              <Fragment key={index}>
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <span className="inline-flex items-center gap-1.5">{item}</span>
              </Fragment>
            ))}
          </div>
        ) : null}
      </div>
      {actions ? <div className="flex gap-2 sm:ml-auto">{actions}</div> : null}
    </div>
  );
}
