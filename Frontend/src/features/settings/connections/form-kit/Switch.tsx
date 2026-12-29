import { cn } from "../../../../components/cn";

interface SwitchProps {
  // Leave out when a visible label points at the switch through its id.
  label?: string | undefined;
  id?: string | undefined;
  describedBy?: string | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean | undefined;
}

export function Switch({ label, id, describedBy, checked, onChange, disabled }: SwitchProps) {
  return (
    <input
      id={id}
      type="checkbox"
      role="switch"
      aria-label={label}
      aria-describedby={describedBy}
      checked={checked}
      disabled={disabled}
      onChange={(event) => {
        onChange(event.target.checked);
      }}
      className={cn(
        "relative h-6 w-10 shrink-0 cursor-pointer appearance-none rounded-lg bg-border-strong align-middle",
        "transition-colors motion-reduce:transition-none",
        "before:absolute before:top-[3px] before:left-[3px] before:size-[18px] before:rounded-[5px] before:bg-surface",
        "before:transition-transform motion-reduce:before:transition-none",
        "hover:bg-border-hover checked:bg-primary checked:before:translate-x-4 checked:hover:bg-primary-hover",
        "disabled:cursor-not-allowed disabled:opacity-60",
      )}
    />
  );
}
