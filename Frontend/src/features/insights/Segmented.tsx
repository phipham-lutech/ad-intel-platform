import { cn } from "../../components/cn";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedProps<T extends string> {
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string | undefined;
}

export function Segmented<T extends string>({ label, options, value, onChange, className }: SegmentedProps<T>) {
  return (
    <div className={cn("min-w-0 overflow-x-auto", className)}>
      <div
        role="group"
        aria-label={label}
        className="inline-flex h-control rounded-control border border-border-strong bg-surface p-0.5"
      >
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => {
                onChange(option.value);
              }}
              className={cn(
                "cursor-pointer rounded-badge px-3 text-table font-medium whitespace-nowrap",
                active ? "bg-primary text-primary-foreground" : "text-foreground-muted hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
