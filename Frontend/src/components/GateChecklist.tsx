import { Check, Minus, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { InfoTip } from "./InfoTip";
import { Tooltip } from "./Tooltip";

import type { LucideIcon } from "lucide-react";

export type GateKey = "days" | "spend" | "installs" | "trust" | "stability";
export type GateStatus = "pass" | "fail" | "na";

export interface GateResult {
  key: GateKey;
  status: GateStatus;
  actual?: string | undefined;
  threshold?: string | undefined;
}

const STATUS_ICON: Record<GateStatus, LucideIcon> = { pass: Check, fail: X, na: Minus };

const STATUS_STYLES: Record<GateStatus, string> = {
  pass: "bg-success-soft text-success",
  fail: "bg-destructive-soft text-destructive",
  na: "bg-surface-muted text-foreground-subtle",
};

interface GateChecklistProps {
  gates: readonly GateResult[];
  variant?: "chips" | "list";
  className?: string | undefined;
}

interface GateMarkProps {
  status: GateStatus;
  size?: "sm" | "md";
}

function GateMark({ status, size = "sm" }: GateMarkProps) {
  const Icon = STATUS_ICON[status];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center rounded-badge",
        size === "sm" ? "size-[18px]" : "size-[22px]",
        STATUS_STYLES[status],
      )}
    >
      <Icon className={size === "sm" ? "size-[11px]" : "size-3"} strokeWidth={2.4} />
    </span>
  );
}

const detailOf = (gate: GateResult): string | null =>
  gate.actual !== undefined && gate.threshold !== undefined ? `${gate.actual} / ${gate.threshold}` : null;

function GateExplanation({ gate, index }: { gate: GateResult; index: number }) {
  const { t } = useTranslation("components");
  const hasFigures = gate.actual !== undefined && gate.threshold !== undefined;
  return (
    <span className="flex flex-col gap-1 py-0.5 whitespace-normal">
      <span className="font-semibold">{`G${String(index + 1)} ${t(`gate.${gate.key}`)} · ${t(`gate.${gate.status}`)}`}</span>
      <span>{t(`gate.about.${gate.key}`)}</span>
      {hasFigures ? (
        <span className="num !text-left">{t("gate.current", { actual: gate.actual, threshold: gate.threshold })}</span>
      ) : null}
    </span>
  );
}

export function GateChecklist({ gates, variant = "chips", className }: GateChecklistProps) {
  const { t } = useTranslation("components");
  const nameOf = (gate: GateResult): string => t(`gate.${gate.key}`);
  const statusOf = (gate: GateResult): string => t(`gate.${gate.status}`);

  if (variant === "list") {
    return (
      <ul aria-label={t("gate.list")} className={cn("flex flex-col", className)}>
        {gates.map((gate, index) => (
          <li
            key={gate.key}
            className="grid grid-cols-[22px_1fr_auto] items-center gap-2.5 border-b border-border py-2.5 last:border-b-0"
          >
            <GateMark status={gate.status} size="md" />
            <span className="flex min-w-0 items-center gap-1">
              <span className="text-body font-medium">{`G${String(index + 1)} ${nameOf(gate)}`}</span>
              <InfoTip
                label={t("gate.explain", { name: `G${String(index + 1)} ${nameOf(gate)}` })}
                content={<GateExplanation gate={gate} index={index} />}
                side="right"
              />
            </span>
            <span className="num text-label font-normal text-foreground-muted">
              {detailOf(gate) ?? <span aria-hidden="true">{statusOf(gate)}</span>}
              <span className="sr-only">{statusOf(gate)}</span>
            </span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <ul aria-label={t("gate.list")} className={cn("inline-flex gap-[3px]", className)}>
      {gates.map((gate) => {
        const detail = detailOf(gate);
        const tip = [`${nameOf(gate)} · ${statusOf(gate)}`, detail].filter(Boolean).join("\n");
        return (
          <li key={gate.key}>
            <Tooltip content={tip}>
              <span tabIndex={0} aria-label={`${nameOf(gate)}: ${statusOf(gate)}`} role="img" className="block">
                <GateMark status={gate.status} />
              </span>
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
}
