import { ChevronDown } from "lucide-react";
import { useId } from "react";

import { cn } from "../../../../components/cn";

import type { HTMLInputTypeAttribute, ReactNode } from "react";

const CONTROL =
  "w-full rounded-control border bg-surface px-3 text-table font-normal text-foreground placeholder:text-foreground-subtle " +
  "hover:border-border-hover disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60";

const borderFor = (error: string | undefined): string => (error ? "border-destructive" : "border-border-strong");

interface FieldShellProps {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  className?: string | undefined;
  children: (ids: { id: string; describedBy: string | undefined; invalid: true | undefined }) => ReactNode;
}

function FieldShell({ label, hint, error, className, children }: FieldShellProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-label text-foreground-muted">
        {label}
      </label>
      {children({ id, describedBy: note ? noteId : undefined, invalid: error ? true : undefined })}
      {note ? (
        <p id={noteId} className={cn("text-label font-normal", error ? "text-destructive" : "text-foreground-muted")}>
          {note}
        </p>
      ) : null}
    </div>
  );
}

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  hint?: string | undefined;
  type?: HTMLInputTypeAttribute | undefined;
  inputMode?: "text" | "decimal" | "numeric" | undefined;
  autoComplete?: string | undefined;
  placeholder?: string | undefined;
  multiline?: boolean | undefined;
  mono?: boolean | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
}

export function TextField({
  label,
  value,
  onChange,
  error,
  hint,
  type = "text",
  inputMode,
  autoComplete,
  placeholder,
  multiline = false,
  mono = false,
  disabled,
  className,
}: TextFieldProps) {
  return (
    <FieldShell label={label} hint={hint} error={error} className={className}>
      {({ id, describedBy, invalid }) =>
        multiline ? (
          <textarea
            id={id}
            value={value}
            rows={5}
            disabled={disabled}
            placeholder={placeholder}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              onChange(event.target.value);
            }}
            className={cn(CONTROL, borderFor(error), "py-1.5", mono && "font-mono text-caption")}
          />
        ) : (
          <input
            id={id}
            type={type}
            value={value}
            inputMode={inputMode}
            autoComplete={autoComplete}
            disabled={disabled}
            placeholder={placeholder}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            onChange={(event) => {
              onChange(event.target.value);
            }}
            className={cn(CONTROL, borderFor(error), "h-control", mono && "font-mono")}
          />
        )
      }
    </FieldShell>
  );
}

export interface FormOption {
  value: string;
  label: string;
}

interface FormSelectProps {
  label: string;
  value: string;
  options: readonly FormOption[];
  onChange: (value: string) => void;
  error?: string | undefined;
  hint?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
}

export function FormSelect({ label, value, options, onChange, error, hint, disabled, className }: FormSelectProps) {
  return (
    <FieldShell label={label} hint={hint} error={error} className={className}>
      {({ id, describedBy, invalid }) => (
        <span className="relative flex min-w-0">
          <select
            id={id}
            value={value}
            disabled={disabled}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            onChange={(event) => {
              onChange(event.target.value);
            }}
            className={cn(CONTROL, borderFor(error), "h-control cursor-pointer appearance-none truncate pr-8")}
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-3 size-3.5 -translate-y-1/2 text-foreground-muted"
          />
        </span>
      )}
    </FieldShell>
  );
}
