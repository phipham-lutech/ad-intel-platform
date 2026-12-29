import { useId } from "react";

import { cn } from "../../../components/cn";

import { SettingRow } from "./SettingRow";

import type { LucideIcon } from "lucide-react";

interface NumberSettingProps {
  icon: LucideIcon;
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
}

export function NumberSetting({ icon, label, hint, value, onChange, error }: NumberSettingProps) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <SettingRow
      icon={icon}
      title={<label htmlFor={id}>{label}</label>}
      hint={error === undefined ? hint : <span className="text-destructive">{error}</span>}
      hintId={noteId}
    >
      <input
        id={id}
        inputMode="numeric"
        value={value}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={noteId}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={cn(
          "num h-control w-28 rounded-control border bg-surface px-3 text-table hover:border-border-hover max-sm:w-full",
          error === undefined ? "border-border-strong" : "border-destructive",
        )}
      />
    </SettingRow>
  );
}
