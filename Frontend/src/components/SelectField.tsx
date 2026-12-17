import { ChevronDown } from "lucide-react";

import { cn } from "./cn";

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectFieldProps {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
  active?: boolean | undefined;
  className?: string | undefined;
}

export function SelectField({ label, value, options, onChange, disabled, active, className }: SelectFieldProps) {
  return (
    <span className={cn("relative inline-flex min-w-0", className)}>
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={cn(
          "h-8 w-full min-w-0 cursor-pointer appearance-none truncate rounded-control border border-border-strong bg-surface",
          "pr-7 pl-2.5 text-table font-medium text-foreground hover:border-foreground-subtle",
          "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60",
          active && "border-primary/50 bg-primary-soft text-primary-soft-fg hover:border-primary",
        )}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2 size-3 -translate-y-1/2 text-foreground-muted"
      />
    </span>
  );
}
