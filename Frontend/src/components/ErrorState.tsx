import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";
import { cn } from "./cn";

import type { ReactNode } from "react";

interface ErrorStateProps {
  title?: string | undefined;
  description?: ReactNode | undefined;
  code?: string | undefined;
  onRetry?: (() => void) | undefined;
  className?: string | undefined;
}

export function ErrorState({ title, description, code, onRetry, className }: ErrorStateProps) {
  const { t } = useTranslation("common");
  return (
    <div role="alert" className={cn("flex flex-col items-center gap-2 px-4 py-12 text-center", className)}>
      <TriangleAlert aria-hidden="true" className="size-6 text-destructive" />
      <p className="text-body font-semibold text-foreground">{title ?? t("state.error")}</p>
      {description ? <p className="text-table text-foreground-muted">{description}</p> : null}
      {code ? (
        <code className="rounded-badge bg-surface-muted px-1.5 py-0.5 font-mono text-caption">{code}</code>
      ) : null}
      {onRetry ? (
        <Button variant="secondary" className="mt-2" onClick={onRetry}>
          {t("state.retry")}
        </Button>
      ) : null}
    </div>
  );
}
