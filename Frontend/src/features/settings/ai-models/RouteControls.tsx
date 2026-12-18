import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { SelectField } from "../../../components/SelectField";

import { modelsOf, priceOf } from "./draft";

import type { LlmProvider, ModelOption, RouteErrorCode } from "./draft";

const CUSTOM = "__custom__";

const INPUT =
  "h-8 w-full min-w-0 rounded-control border bg-surface px-2.5 font-mono text-caption text-foreground " +
  "placeholder:text-foreground-subtle hover:border-foreground-subtle disabled:cursor-not-allowed " +
  "disabled:bg-surface-muted disabled:opacity-60";

export function FieldNote({ tone, children }: { tone: "muted" | "warning" | "error"; children: string }) {
  return (
    <p
      className={cn(
        "text-caption",
        tone === "muted" && "text-foreground-muted",
        tone === "warning" && "text-warning",
        tone === "error" && "text-destructive",
      )}
    >
      {children}
    </p>
  );
}

interface ModelPickerProps {
  label: string;
  customLabel: string;
  provider: LlmProvider;
  model: string;
  custom: boolean;
  models: readonly ModelOption[];
  disabled: boolean;
  error: RouteErrorCode | undefined;
  onChange: (model: string, custom: boolean) => void;
}

// Known ids of the provider plus "another model": an id outside the list is kept as typed.
export function ModelPicker({
  label,
  customLabel,
  provider,
  model,
  custom,
  models,
  disabled,
  error,
  onChange,
}: ModelPickerProps) {
  const { t } = useTranslation("settingsAi");
  const known = modelsOf(models, provider);
  const price = custom ? null : priceOf(models, provider, model);
  return (
    <div className="flex w-44 flex-col gap-1 whitespace-normal">
      <SelectField
        label={label}
        value={custom ? CUSTOM : model}
        disabled={disabled}
        options={[
          ...known.map((option) => ({ value: option.model, label: option.model })),
          { value: CUSTOM, label: t("customModel") },
        ]}
        onChange={(value) => {
          if (value === CUSTOM) onChange("", true);
          else onChange(value, false);
        }}
      />
      {custom ? (
        <input
          aria-label={customLabel}
          value={model}
          disabled={disabled}
          placeholder={t("customPlaceholder")}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          className={cn(INPUT, error ? "border-destructive" : "border-border-strong")}
          onChange={(event) => {
            onChange(event.target.value, true);
          }}
        />
      ) : null}
      {error ? <FieldNote tone="error">{t(`errors.${error}`)}</FieldNote> : null}
      {!error && price ? (
        <FieldNote tone="muted">
          {t("price", { input: price.input_usd_per_million_tokens, output: price.output_usd_per_million_tokens })}
        </FieldNote>
      ) : null}
      {!error && custom ? <FieldNote tone="muted">{t("priceUnknown")}</FieldNote> : null}
    </div>
  );
}
