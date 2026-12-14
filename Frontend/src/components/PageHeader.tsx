import { Fragment } from "react";

import { MENU_TONE_CLASS, useActiveNav } from "./activeNav";
import { cn } from "./cn";

import type { MenuTone } from "./activeNav";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface PageIdentity {
  icon: LucideIcon;
  tone: MenuTone;
  context?: string | undefined;
}

interface PageHeaderProps {
  title: string;
  meta?: readonly ReactNode[] | undefined;
  breadcrumb?: ReactNode | undefined;
  actions?: ReactNode | undefined;
  identity?: PageIdentity | undefined;
  className?: string | undefined;
}

export function PageHeader({ title, meta, breadcrumb, actions, identity, className }: PageHeaderProps) {
  const activeNav = useActiveNav();
  const resolved: PageIdentity | undefined =
    identity ??
    (activeNav && !breadcrumb
      ? { icon: activeNav.icon, tone: activeNav.tone, context: activeNav.groupLabel }
      : undefined);
  const lineItems = [...(resolved?.context ? [resolved.context] : []), ...(meta ?? [])];
  return (
    <div className={cn("flex flex-wrap items-end gap-3", className)}>
      <div className="flex min-w-0 max-w-full items-center gap-3">
        {resolved ? (
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-panel border border-border bg-surface"
          >
            <resolved.icon className={cn("size-5", MENU_TONE_CLASS[resolved.tone])} />
          </span>
        ) : null}
        <div className="min-w-0">
          {breadcrumb ? <div className="mb-1 text-label font-normal text-foreground-muted">{breadcrumb}</div> : null}
          <h1 title={title} className="truncate text-page text-foreground">
            {title}
          </h1>
          {lineItems.length > 0 ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-label font-normal text-foreground-muted">
              {lineItems.map((item, index) => (
                <Fragment key={index}>
                  {index > 0 ? <span aria-hidden="true">·</span> : null}
                  <span className="inline-flex items-center gap-1.5">{item}</span>
                </Fragment>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {actions ? <div className="flex gap-2 sm:ml-auto">{actions}</div> : null}
    </div>
  );
}
