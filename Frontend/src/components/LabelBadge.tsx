import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { Tooltip } from "./Tooltip";

export type Label = "winner" | "candidate" | "learning" | "fatigued" | "underperform";

export const LABELS: readonly Label[] = ["winner", "candidate", "learning", "fatigued", "underperform"];

export const isLabel = (value: unknown): value is Label => LABELS.some((label) => label === value);

const LABEL_STYLES: Record<Label, string> = {
  winner: "bg-success-soft text-success",
  candidate: "bg-primary-soft text-primary-soft-fg",
  learning: "bg-neutral-badge text-neutral-badge-fg",
  fatigued: "bg-warning-soft text-warning",
  underperform: "bg-destructive-soft text-destructive",
};

interface LabelBadgeProps {
  label: Label;
  platformOnly?: boolean | undefined;
  className?: string | undefined;
}

export function LabelBadge({ label, platformOnly = false, className }: LabelBadgeProps) {
  const { t } = useTranslation("components");
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <span
        className={cn(
          "inline-flex h-[22px] items-center rounded-badge px-2 text-label whitespace-nowrap",
          LABEL_STYLES[label],
        )}
      >
        {t(`label.${label}`)}
      </span>
      {platformOnly ? (
        <Tooltip content={t("label.platformOnlyTip")}>
          <span
            tabIndex={0}
            className="inline-flex h-5 cursor-help items-center rounded-badge bg-warning-soft px-1.5 text-caption font-medium text-warning"
          >
            {t("label.platformOnly")}
          </span>
        </Tooltip>
      ) : null}
    </span>
  );
}
