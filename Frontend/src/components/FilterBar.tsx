import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { formatRangeCaption, OS_VALUES, PLATFORM_VALUES, RANGE_VALUES, resolveRange } from "./filters";
import { SelectField } from "./SelectField";

import type { FilterState } from "./filters";
import type { SelectOption } from "./SelectField";

export interface AppOption {
  id: string;
  name: string;
}

interface FilterBarProps {
  value: FilterState;
  onChange: (next: FilterState) => void;
  apps: readonly AppOption[];
  disabled?: boolean | undefined;
  now?: Date | undefined;
  className?: string | undefined;
}

const FIELD = "max-lg:flex-[1_1_calc(50%-0.25rem)]";

export function FilterBar({ value, onChange, apps, disabled, now, className }: FilterBarProps) {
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
  const rangeOptions = RANGE_VALUES.map((range) => ({ value: range, label: t(`filters.range${range}`) }));
  const window = resolveRange(value.range, now);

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
        className={FIELD}
        onChange={(app) => {
          onChange({ ...value, app });
        }}
      />
      <SelectField
        label={t("filters.os")}
        value={value.os}
        options={osOptions}
        disabled={disabled}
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
        className={FIELD}
        onChange={(platform) => {
          onChange({ ...value, platform: PLATFORM_VALUES.find((v) => v === platform) ?? value.platform });
        }}
      />
      <SelectField
        label={t("filters.range")}
        value={value.range}
        options={rangeOptions}
        disabled={disabled}
        className={FIELD}
        onChange={(range) => {
          onChange({ ...value, range: RANGE_VALUES.find((v) => v === range) ?? value.range });
        }}
      />
      <span
        title={t("filters.window", { from: window.from, to: window.to })}
        className="num hidden text-caption font-normal text-foreground-muted lg:inline"
      >
        {formatRangeCaption(window)}
      </span>
    </div>
  );
}
