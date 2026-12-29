import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { Tooltip } from "../../components/Tooltip";

import { LIFT_BASES } from "./model";

import type { LiftBasis } from "./model";

interface BasisSwitchProps {
  value: LiftBasis;
  onChange: (value: LiftBasis) => void;
}

const TIP_KEYS: Record<LiftBasis, string> = { mmp: "lift.basis.mmpTip", platform_only: "lift.basis.platformOnlyTip" };

export function BasisSwitch({ value, onChange }: BasisSwitchProps) {
  const { t } = useTranslation("insights");
  return (
    <div
      role="group"
      aria-label={t("lift.basis.label")}
      className="inline-flex h-control rounded-control border border-border-strong bg-surface p-0.5"
    >
      {LIFT_BASES.map((basis) => {
        const active = basis === value;
        return (
          <Tooltip key={basis} content={t(TIP_KEYS[basis])}>
            <button
              type="button"
              aria-pressed={active}
              onClick={() => {
                onChange(basis);
              }}
              className={cn(
                "cursor-pointer rounded-badge px-3 text-table font-medium whitespace-nowrap",
                active ? "bg-primary text-primary-foreground" : "text-foreground-muted hover:text-foreground",
              )}
            >
              {t(`lift.basis.${basis}`)}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
