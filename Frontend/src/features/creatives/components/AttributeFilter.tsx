import { useId } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { SelectField } from "../../../components/SelectField";
import { ATTRIBUTE_NAMES, MAX_VALUE_LENGTH } from "../attributes";

interface AttributeFilterProps {
  attribute: string;
  onAttributeChange: (attribute: string) => void;
  value: string;
  onValueChange: (value: string) => void;
  suggestions: readonly string[];
}

export function AttributeFilter({
  attribute,
  onAttributeChange,
  value,
  onValueChange,
  suggestions,
}: AttributeFilterProps) {
  const { t } = useTranslation("creatives");
  const listId = useId();
  return (
    <div className="flex min-w-0 items-center gap-2 max-lg:grid max-lg:grid-cols-2">
      <SelectField
        label={t("toolbar.attribute")}
        value={attribute}
        active={attribute !== ""}
        options={[
          { value: "", label: t("toolbar.anyAttribute") },
          ...ATTRIBUTE_NAMES.map((name) => ({ value: name, label: t(`attributes.names.${name}`) })),
        ]}
        onChange={onAttributeChange}
      />
      <input
        type="text"
        aria-label={t("toolbar.attributeValue")}
        placeholder={t("toolbar.anyValue")}
        list={listId}
        maxLength={MAX_VALUE_LENGTH}
        value={value}
        disabled={attribute === ""}
        onChange={(event) => {
          onValueChange(event.target.value);
        }}
        className={cn(
          "h-control w-full min-w-0 rounded-control border border-border-strong bg-surface px-3 text-table lg:w-36",
          "text-foreground placeholder:text-foreground-subtle hover:border-border-hover",
          "disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-muted",
          "[&::-webkit-calendar-picker-indicator]:hidden!",
        )}
      />
      <datalist id={listId}>
        {suggestions.map((suggestion) => (
          <option key={suggestion} value={suggestion} />
        ))}
      </datalist>
    </div>
  );
}
