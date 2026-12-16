import { Eye, EyeOff } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";

import type { LucideIcon } from "lucide-react";
import type { InputHTMLAttributes, Ref } from "react";

export type FieldTone = "default" | "inverse";

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className"> {
  label: string;
  error?: string | undefined;
  inputRef?: Ref<HTMLInputElement> | undefined;
  mono?: boolean | undefined;
  revealable?: boolean | undefined;
  tone?: FieldTone | undefined;
  icon?: LucideIcon | undefined;
}

const TONE_STYLES: Record<
  FieldTone,
  { label: string; input: string; border: string; invalid: string; icon: string; reveal: string; error: string }
> = {
  default: {
    label: "text-label text-foreground",
    input:
      "h-9 rounded-control bg-surface px-2.5 text-body text-foreground placeholder:text-foreground-subtle " +
      "hover:border-foreground-subtle disabled:bg-surface-muted",
    border: "border-border-strong",
    invalid: "border-destructive",
    icon: "left-2.5 text-foreground-subtle",
    reveal: "right-1 size-7 rounded-control text-foreground-muted hover:bg-surface-muted hover:text-foreground",
    error: "text-label text-destructive",
  },
  inverse: {
    label: "text-label font-semibold text-white/90",
    input:
      "h-11 rounded-panel bg-white/[0.07] px-3.5 text-body text-white placeholder:text-white/40 " +
      "hover:border-white/30 focus:border-accent-light focus:bg-white/10 focus:outline-none " +
      "focus:ring-2 focus:ring-accent-light/30",
    border: "border-white/15",
    invalid: "border-on-brand-danger",
    icon: "left-3.5 text-white/45",
    reveal: "right-1.5 size-8 rounded-control text-white/55 hover:bg-white/10 hover:text-white",
    error: "text-label text-on-brand-danger",
  },
};

export function TextField({
  label,
  error,
  inputRef,
  mono = false,
  revealable = false,
  tone = "default",
  icon: Icon,
  type,
  ...rest
}: TextFieldProps) {
  const { t } = useTranslation("auth");
  const id = useId();
  const errorId = `${id}-error`;
  const [revealed, setRevealed] = useState(false);
  const resolvedType = revealable && revealed ? "text" : type;
  const styles = TONE_STYLES[tone];
  return (
    <div className={cn("flex flex-col", tone === "inverse" ? "gap-1.5" : "gap-1")}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <div className="relative">
        {Icon ? (
          <Icon
            aria-hidden="true"
            className={cn("pointer-events-none absolute top-1/2 size-4 -translate-y-1/2", styles.icon)}
          />
        ) : null}
        <input
          {...rest}
          ref={inputRef}
          id={id}
          type={resolvedType}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn(
            "w-full border disabled:cursor-not-allowed disabled:opacity-60",
            styles.input,
            error ? styles.invalid : styles.border,
            mono && "font-mono tracking-widest tabular-nums",
            Icon && (tone === "inverse" ? "pl-10" : "pl-8"),
            revealable && (tone === "inverse" ? "pr-11" : "pr-9"),
          )}
        />
        {revealable ? (
          <button
            type="button"
            aria-label={revealed ? t("login.hidePassword") : t("login.showPassword")}
            aria-pressed={revealed}
            onClick={() => {
              setRevealed((current) => !current);
            }}
            className={cn(
              "absolute top-1/2 flex -translate-y-1/2 cursor-pointer items-center justify-center",
              styles.reveal,
            )}
          >
            {revealed ? (
              <EyeOff aria-hidden="true" className="size-4" />
            ) : (
              <Eye aria-hidden="true" className="size-4" />
            )}
          </button>
        ) : null}
      </div>
      {error ? (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
