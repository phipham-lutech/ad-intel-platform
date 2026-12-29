import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { Tooltip } from "./Tooltip";

export type Label = "winner" | "candidate" | "learning" | "fatigued" | "underperform";

export const LABELS: readonly Label[] = ["winner", "candidate", "learning", "fatigued", "underperform"];

export const isLabel = (value: unknown): value is Label => LABELS.some((label) => label === value);

const LABEL_BLOCK: Record<Label, string> = {
  winner: "bg-mint",
  candidate: "bg-logo-mid",
  learning: "bg-mark-idle",
  fatigued: "bg-sun",
  underperform: "bg-coral",
};

interface LabelBadgeProps {
  label: Label;
  platformOnly?: boolean | undefined;
  className?: string | undefined;
}

export function LabelBadge({ label, platformOnly = false, className }: LabelBadgeProps) {
  const { t } = useTranslation("components");
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-x-2 gap-y-1", className)}>
      <span className="inline-flex items-center gap-2 text-table font-semibold whitespace-nowrap text-foreground">
        <span aria-hidden="true" className={cn("size-[11px] shrink-0 rounded-block", LABEL_BLOCK[label])} />
        {t(`label.${label}`)}
      </span>
      {platformOnly ? (
        <Tooltip content={t("label.platformOnlyTip")}>
          <span
            tabIndex={0}
            className="inline-flex h-6 cursor-help items-center rounded-badge bg-warning-soft px-2 text-label font-semibold whitespace-nowrap text-warning"
          >
            {t("label.platformOnly")}
          </span>
        </Tooltip>
      ) : null}
    </span>
  );
}
