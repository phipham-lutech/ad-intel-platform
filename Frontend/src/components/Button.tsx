import { Loader2 } from "lucide-react";

import { cn } from "./cn";

import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";

const VARIANT_STYLES: Record<ButtonVariant, string> = {
  primary: "border-primary bg-primary text-primary-foreground hover:border-primary-hover hover:bg-primary-hover",
  secondary: "border-border-strong bg-surface text-foreground hover:border-foreground-subtle",
  ghost: "border-transparent bg-transparent text-foreground-muted hover:bg-surface-muted hover:text-foreground",
  destructive: "border-destructive bg-destructive text-primary-foreground hover:opacity-90",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | undefined;
  loading?: boolean | undefined;
  iconOnly?: boolean | undefined;
}

export function Button({
  variant = "primary",
  loading = false,
  iconOnly = false,
  type = "button",
  className,
  disabled,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      data-variant={variant}
      aria-busy={loading || undefined}
      disabled={disabled === true || loading}
      className={cn(
        "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-control border text-table font-medium whitespace-nowrap",
        "active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50",
        iconOnly ? "w-8 px-0" : "px-3",
        VARIANT_STYLES[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : null}
      {children}
    </button>
  );
}
