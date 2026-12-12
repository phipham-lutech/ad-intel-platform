import { Inbox } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "./cn";

import type { ReactNode } from "react";

interface EmptyStateProps {
  title?: string | undefined;
  description?: ReactNode | undefined;
  action?: ReactNode | undefined;
  className?: string | undefined;
}

export function EmptyState({ title, description, action, className }: EmptyStateProps) {
  const { t } = useTranslation("common");
  return (
    <div className={cn("flex flex-col items-center gap-2 px-4 py-12 text-center", className)}>
      <Inbox aria-hidden="true" className="size-6 text-foreground-subtle" />
      <p className="text-body font-semibold text-foreground">{title ?? t("state.empty")}</p>
      {description ? <p className="text-table text-foreground-muted">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
