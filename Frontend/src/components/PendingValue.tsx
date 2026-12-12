import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { isPendingValue } from "./format";
import { Tooltip } from "./Tooltip";

import type { NumericInput } from "./format";

interface PendingValueProps {
  value: NumericInput | null | undefined;
  format?: ((value: NumericInput) => string) | undefined;
  reason?: string | undefined;
  className?: string | undefined;
}

export function PendingValue({ value, format, reason, className }: PendingValueProps) {
  const { t } = useTranslation("components");
  if (isPendingValue(value)) {
    const label = t("pending.label");
    const tip = reason ? `${label} · ${reason}` : label;
    return (
      <Tooltip content={tip}>
        <span tabIndex={0} className={cn("cursor-help text-foreground-subtle", className)}>
          <span aria-hidden="true">—</span>
          <span className="sr-only">{label}</span>
        </span>
      </Tooltip>
    );
  }
  return <span className={className}>{format ? format(value) : String(value)}</span>;
}
