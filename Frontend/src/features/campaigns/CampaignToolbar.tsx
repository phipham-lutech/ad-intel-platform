import { Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { FilterBar } from "../../components/FilterBar";
import { isLabel, LABELS } from "../../components/LabelBadge";
import { SelectField } from "../../components/SelectField";

import type { AppOption } from "../../components/FilterBar";
import type { FilterState } from "../../components/filters";
import type { Label } from "../../components/LabelBadge";

interface CampaignToolbarProps {
  filters: FilterState;
  onFiltersChange: (next: FilterState) => void;
  apps: readonly AppOption[];
  label: Label | "all";
  onLabelChange: (label: Label | "all") => void;
  search: string;
  onSearchChange: (text: string) => void;
  canClear: boolean;
  onClear: () => void;
}

export function CampaignToolbar({
  filters,
  onFiltersChange,
  apps,
  label,
  onLabelChange,
  search,
  onSearchChange,
  canClear,
  onClear,
}: CampaignToolbarProps) {
  const { t } = useTranslation("campaigns");
  const { t: tc } = useTranslation("components");

  const labelOptions = [
    { value: "all", label: t("toolbar.allLabels") },
    ...LABELS.map((value) => ({ value, label: tc(`label.${value}`) })),
  ];

  return (
    <div
      role="search"
      aria-label={t("toolbar.group")}
      className="flex min-w-0 flex-wrap items-center gap-2 border-b border-border p-3"
    >
      <label className="relative block min-w-[200px] flex-[1_1_220px] lg:max-w-[280px]">
        <span className="sr-only">{t("search.label")}</span>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-foreground-muted"
        />
        <input
          type="search"
          value={search}
          placeholder={t("search.placeholder")}
          onChange={(event) => {
            onSearchChange(event.target.value);
          }}
          className="h-8 w-full rounded-control border border-border-strong bg-surface pr-2.5 pl-8 text-table placeholder:text-foreground-subtle hover:border-foreground-subtle"
        />
      </label>
      <SelectField
        label={t("toolbar.label")}
        value={label}
        options={labelOptions}
        active={label !== "all"}
        className="max-lg:flex-[1_1_calc(50%-0.25rem)]"
        onChange={(value) => {
          onLabelChange(isLabel(value) ? value : "all");
        }}
      />
      <FilterBar value={filters} onChange={onFiltersChange} apps={apps} className="max-lg:flex-[1_1_100%]" />
      {canClear ? (
        <Button variant="ghost" onClick={onClear} className="ml-auto max-lg:ml-0">
          <X aria-hidden="true" className="size-3.5" />
          {t("toolbar.clear")}
        </Button>
      ) : null}
    </div>
  );
}
