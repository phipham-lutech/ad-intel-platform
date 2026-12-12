import { Eye, EyeOff } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";

import type { InputHTMLAttributes, Ref } from "react";

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className"> {
  label: string;
  error?: string | undefined;
  inputRef?: Ref<HTMLInputElement> | undefined;
  mono?: boolean | undefined;
  revealable?: boolean | undefined;
}

const INPUT_STYLES =
  "h-9 w-full rounded-control border bg-surface px-2.5 text-body text-foreground placeholder:text-foreground-subtle " +
  "hover:border-foreground-subtle disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60";

export function TextField({ label, error, inputRef, mono = false, revealable = false, type, ...rest }: TextFieldProps) {
  const { t } = useTranslation("auth");
  const id = useId();
  const errorId = `${id}-error`;
  const [revealed, setRevealed] = useState(false);
  const resolvedType = revealable && revealed ? "text" : type;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label text-foreground">
        {label}
      </label>
      <div className="relative">
        <input
          {...rest}
          ref={inputRef}
          id={id}
          type={resolvedType}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn(
            INPUT_STYLES,
            error ? "border-destructive" : "border-border-strong",
            mono && "font-mono tracking-widest tabular-nums",
            revealable && "pr-9",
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
            className="absolute top-1/2 right-1 flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-control text-foreground-muted hover:bg-surface-muted hover:text-foreground"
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
        <p id={errorId} className="text-label text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
