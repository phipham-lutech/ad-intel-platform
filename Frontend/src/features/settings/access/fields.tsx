import { Check } from "lucide-react";
import { useId } from "react";

import { cn } from "../../../components/cn";
import { SelectField } from "../../../components/SelectField";

import type { SelectOption } from "../../../components/SelectField";
import type { ReactNode } from "react";

const INPUT_STYLES = cn(
  "h-control w-full min-w-0 rounded-control border border-border-strong bg-surface px-3 text-table text-foreground",
  "placeholder:text-foreground-subtle hover:border-border-hover",
  "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60",
  "aria-[invalid=true]:border-destructive",
);

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "email" | "password" | "number" | "date" | undefined;
  inputMode?: "numeric" | "text" | undefined;
  maxLength?: number | undefined;
  placeholder?: string | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  disabled?: boolean | undefined;
  autoComplete?: string | undefined;
  autoFocus?: boolean | undefined;
  className?: string | undefined;
  numeric?: boolean | undefined;
}

export function TextField({
  label,
  value,
  onChange,
  type = "text",
  inputMode,
  maxLength,
  placeholder,
  hint,
  error,
  disabled,
  autoComplete,
  autoFocus,
  className,
  numeric = false,
}: TextFieldProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-label text-foreground-muted">
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        inputMode={inputMode}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={note === undefined ? undefined : noteId}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={cn(INPUT_STYLES, numeric && "num")}
      />
      {note === undefined ? null : (
        <p
          id={noteId}
          className={cn("text-label font-normal", error === undefined ? "text-foreground-muted" : "text-destructive")}
        >
          {note}
        </p>
      )}
    </div>
  );
}

interface CheckboxFieldProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean | undefined;
  className?: string | undefined;
}

export function CheckboxField({ label, checked, onChange, disabled, className }: CheckboxFieldProps) {
  return (
    <label
      className={cn(
        "inline-flex min-h-9 cursor-pointer items-center gap-2 text-table text-foreground",
        disabled && "cursor-not-allowed opacity-60",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className="size-4 shrink-0 accent-primary"
      />
      {label}
    </label>
  );
}

interface ChipCheckboxProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean | undefined;
}

export function ChipCheckbox({ label, checked, onChange, disabled }: ChipCheckboxProps) {
  return (
    <label
      className={cn(
        "relative inline-flex h-9 max-w-full cursor-pointer items-center gap-2 rounded-control border px-3 text-table",
        "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring",
        "has-disabled:cursor-not-allowed has-disabled:opacity-60",
        checked
          ? "border-primary bg-primary-soft font-semibold text-primary-soft-fg"
          : "border-border-strong bg-surface font-medium text-foreground not-has-disabled:hover:border-border-hover",
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className="sr-only"
      />
      {checked ? <Check aria-hidden="true" className="size-3.5 shrink-0" /> : null}
      <span className="truncate">{label}</span>
    </label>
  );
}

export type Tone = "success" | "warning" | "destructive" | "neutral" | "primary";

const TONE_STYLES: Record<Tone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  destructive: "bg-destructive-soft text-destructive",
  neutral: "bg-neutral-badge text-neutral-badge-fg",
  primary: "bg-primary-soft text-primary-soft-fg",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone | undefined; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-badge px-2 text-label whitespace-nowrap",
        TONE_STYLES[tone],
      )}
    >
      {children}
    </span>
  );
}

export function FieldGroup({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1 text-label text-foreground-muted">{legend}</legend>
      {children}
    </fieldset>
  );
}

interface LabelledSelectProps {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
  hint?: string | undefined;
  error?: string | undefined;
}

export function LabelledSelect({ label, value, options, onChange, disabled, hint, error }: LabelledSelectProps) {
  const note = error ?? hint;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span aria-hidden="true" className="text-label text-foreground-muted">
        {label}
      </span>
      <SelectField label={label} value={value} options={options} onChange={onChange} disabled={disabled} />
      {note === undefined ? null : (
        <p
          role={error === undefined ? undefined : "alert"}
          className={cn("text-label font-normal", error === undefined ? "text-foreground-muted" : "text-destructive")}
        >
          {note}
        </p>
      )}
    </div>
  );
}
