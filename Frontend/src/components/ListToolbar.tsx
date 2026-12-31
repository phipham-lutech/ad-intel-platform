import { Search, SlidersHorizontal, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";
import { cn } from "./cn";
import { FilterBar } from "./FilterBar";
import { DEFAULT_FILTERS } from "./filters";
import { isLabel, LABELS } from "./LabelBadge";
import { SelectField } from "./SelectField";

import type { AppOption } from "./FilterBar";
import type { FilterState, RangePreset } from "./filters";
import type { Label } from "./LabelBadge";
import type { ReactNode } from "react";

interface ListToolbarProps {
  ariaLabel: string;
  filters: FilterState;
  onFiltersChange: (next: FilterState) => void;
  apps: readonly AppOption[];
  defaultRange?: RangePreset | undefined;
  search?:
    | { label: string; placeholder: string; value: string; onChange: (text: string) => void; maxLength?: number }
    | undefined;
  label?: { value: Label | "all"; onChange: (label: Label | "all") => void } | undefined;
  // Criteria only one screen has; they sit after the shared ones and collapse with them.
  extra?: ReactNode;
  extraActive?: number | undefined;
  // Controls that are not criteria, such as a view switch.
  trailing?: ReactNode;
  onClear: () => void;
  className?: string | undefined;
}

const countActive = (filters: FilterState, defaultRange: RangePreset): number => {
  const defaults = { ...DEFAULT_FILTERS, range: defaultRange };
  return (["app", "os", "platform", "range"] as const).filter((key) => filters[key] !== defaults[key]).length;
};

export function ListToolbar({
  ariaLabel,
  filters,
  onFiltersChange,
  apps,
  defaultRange = "30d",
  search,
  label,
  extra,
  extraActive = 0,
  trailing,
  onClear,
  className,
}: ListToolbarProps) {
  const { t } = useTranslation("components");
  const fieldsId = useId();
  const [open, setOpen] = useState(false);

  const active =
    countActive(filters, defaultRange) + (label === undefined || label.value === "all" ? 0 : 1) + extraActive;
  const canClear = active > 0 || (search !== undefined && search.value !== "");

  return (
    <div role="search" aria-label={ariaLabel} className={cn("flex min-w-0 flex-wrap items-center gap-2", className)}>
      {search === undefined ? null : (
        <label className="relative block min-w-0 flex-[1_1_180px] lg:max-w-[280px] lg:min-w-[200px]">
          <span className="sr-only">{search.label}</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-foreground-muted"
          />
          <input
            type="search"
            value={search.value}
            placeholder={search.placeholder}
            maxLength={search.maxLength}
            onChange={(event) => {
              search.onChange(event.target.value);
            }}
            className={cn(
              "h-control w-full rounded-control border border-border-strong bg-surface pr-2.5 pl-9 text-table",
              "placeholder:text-foreground-subtle hover:border-border-hover",
            )}
          />
        </label>
      )}
      <Button
        variant="secondary"
        aria-expanded={open}
        aria-controls={fieldsId}
        className="lg:hidden"
        onClick={() => {
          setOpen(!open);
        }}
      >
        <SlidersHorizontal aria-hidden="true" className="size-4" />
        {active === 0 ? t("toolbar.filters") : t("toolbar.filtersCount", { count: active })}
      </Button>
      <div
        id={fieldsId}
        className={cn("contents max-lg:order-last max-lg:w-full", open ? "max-lg:grid max-lg:gap-2" : "max-lg:hidden")}
      >
        {label === undefined ? null : (
          <SelectField
            label={t("toolbar.label")}
            value={label.value}
            options={[
              { value: "all", label: t("toolbar.allLabels") },
              ...LABELS.map((value) => ({ value, label: t(`label.${value}`) })),
            ]}
            active={label.value !== "all"}
            onChange={(value) => {
              label.onChange(isLabel(value) ? value : "all");
            }}
          />
        )}
        <FilterBar value={filters} onChange={onFiltersChange} apps={apps} defaultRange={defaultRange} />
        {extra}
      </div>
      {canClear ? (
        <Button variant="ghost" onClick={onClear}>
          <X aria-hidden="true" className="size-3.5" />
          {t("toolbar.clear")}
        </Button>
      ) : null}
      {trailing === undefined ? null : <div className="ml-auto flex items-center gap-2">{trailing}</div>}
    </div>
  );
}
