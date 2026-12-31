import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { SelectField } from "../../components/SelectField";

import { shareText } from "./performanceModel";

export interface AttributeOption {
  value: string;
  label: string;
  known: number | null;
}

interface AttributePickerProps {
  options: readonly AttributeOption[];
  value: string;
  onChange: (value: string) => void;
}

export function AttributePicker({ options, value, onChange }: AttributePickerProps) {
  const { t } = useTranslation("insights");
  const describe = (option: AttributeOption): string =>
    option.known === null
      ? option.label
      : t("performance.picker.option", { attribute: option.label, percent: shareText(option.known) });

  return (
    <>
      <SelectField
        label={t("performance.picker.label")}
        value={value}
        options={options.map((option) => ({ value: option.value, label: describe(option) }))}
        onChange={onChange}
        className="w-full max-w-sm @4xl:hidden"
      />
      <div role="group" aria-label={t("performance.picker.label")} className="hidden self-start @4xl:block">
        <p
          aria-hidden="true"
          className="flex h-[38px] items-center justify-between px-2.5 text-label font-semibold text-foreground-muted"
        >
          <span>{t("performance.picker.name")}</span>
          <span>{t("performance.picker.known")}</span>
        </p>
        <ul className="flex flex-col gap-0.5">
          {options.map((option) => {
            const active = option.value === value;
            return (
              <li key={option.value}>
                <button
                  type="button"
                  aria-pressed={active}
                  aria-label={describe(option)}
                  onClick={() => {
                    onChange(option.value);
                  }}
                  className={cn(
                    "flex h-9 w-full cursor-pointer items-center justify-between gap-3 rounded-control px-2.5",
                    "text-table",
                    active ? "bg-primary-soft font-semibold text-primary-soft-fg" : "font-medium hover:bg-wash",
                  )}
                >
                  <span className="min-w-0 truncate">{option.label}</span>
                  <span className={cn("num font-normal", active ? "" : "text-foreground-muted")}>
                    {shareText(option.known)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}
