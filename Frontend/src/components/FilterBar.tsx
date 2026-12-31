import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { DateRangeField } from "./DateRangeField";
import { DEFAULT_FILTERS, filterWindow, OS_VALUES, PLATFORM_VALUES } from "./filters";
import { SelectField } from "./SelectField";

import type { FilterState, RangePreset } from "./filters";
import type { SelectOption } from "./SelectField";

export interface AppOption {
  id: string;
  name: string;
}

interface FilterBarProps {
  value: FilterState;
  onChange: (next: FilterState) => void;
  apps: readonly AppOption[];
  defaultRange?: RangePreset | undefined;
  disabled?: boolean | undefined;
  now?: Date | undefined;
  className?: string | undefined;
}

const FIELD = "max-lg:flex-[1_1_calc(50%-0.25rem)]";

export function FilterBar({ value, onChange, apps, defaultRange = "30d", disabled, now, className }: FilterBarProps) {
  const { t } = useTranslation("components");

  const appOptions: SelectOption[] = [
    { value: "all", label: t("filters.allApps") },
    ...apps.map((app) => ({ value: app.id, label: app.name })),
  ];
  if (value.app !== "all" && !apps.some((app) => app.id === value.app)) {
    appOptions.push({ value: value.app, label: value.app });
  }
  const osOptions = OS_VALUES.map((os) => ({
    value: os,
    label: os === "all" ? t("filters.allOs") : t(`filters.${os}`),
  }));
  const platformOptions = PLATFORM_VALUES.map((platform) => ({
    value: platform,
    label: platform === "all" ? t("filters.allPlatforms") : t(`filters.${platform}`),
  }));
  const window = filterWindow(value, now);

  return (
    <div
      role="group"
      aria-label={t("filters.group")}
      className={cn("flex min-w-0 flex-wrap items-center gap-2 max-lg:w-full max-lg:gap-1.5", className)}
    >
      <SelectField
        label={t("filters.app")}
        value={value.app}
        options={appOptions}
        disabled={disabled}
        active={value.app !== DEFAULT_FILTERS.app}
        className={cn(FIELD, "lg:max-w-[200px]")}
        onChange={(app) => {
          onChange({ ...value, app });
        }}
      />
      <SelectField
        label={t("filters.os")}
        value={value.os}
        options={osOptions}
        disabled={disabled}
        active={value.os !== DEFAULT_FILTERS.os}
        className={FIELD}
        onChange={(os) => {
          onChange({ ...value, os: OS_VALUES.find((v) => v === os) ?? value.os });
        }}
      />
      <SelectField
        label={t("filters.platform")}
        value={value.platform}
        options={platformOptions}
        disabled={disabled}
        active={value.platform !== DEFAULT_FILTERS.platform}
        className={FIELD}
        onChange={(platform) => {
          onChange({ ...value, platform: PLATFORM_VALUES.find((v) => v === platform) ?? value.platform });
        }}
      />
      <DateRangeField
        range={value.range}
        window={window}
        now={now}
        disabled={disabled}
        active={value.range !== defaultRange}
        className={FIELD}
        onChange={(next) => {
          onChange({ ...value, range: next.range, window: next.range === "custom" ? next.window : undefined });
        }}
      />
    </div>
  );
}
