import { Loader2 } from "lucide-react";

import { cn } from "./cn";

import type { ButtonHTMLAttributes } from "react";

export type ButtonSize = "md" | "sm";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";

const VARIANT_STYLES: Record<ButtonVariant, string> = {
  primary: "border-primary bg-primary text-primary-foreground hover:border-primary-hover hover:bg-primary-hover",
  secondary: "border-border-strong bg-surface text-foreground hover:border-border-hover hover:bg-wash",
  ghost: "border-transparent bg-transparent text-primary hover:bg-primary-soft",
  destructive: "border-destructive bg-destructive text-primary-foreground hover:opacity-90",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize | undefined;
  loading?: boolean | undefined;
  iconOnly?: boolean | undefined;
}

export function Button({
  variant = "primary",
  size = "md",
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
        "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-control border text-table font-semibold whitespace-nowrap",
        "active:translate-y-px disabled:cursor-not-allowed",
        size === "sm" ? "h-8" : "h-control",
        iconOnly ? cn("px-0", size === "sm" ? "w-8" : "w-control") : size === "sm" ? "px-3" : "px-3.5",
        VARIANT_STYLES[variant],
        iconOnly && variant === "ghost" && "text-foreground-muted hover:bg-surface-muted hover:text-foreground",
        loading ? "opacity-70" : "disabled:border-border disabled:bg-surface-muted disabled:text-foreground-subtle",
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : null}
      {children}
    </button>
  );
}
