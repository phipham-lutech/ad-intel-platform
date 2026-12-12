import { cn } from "../../../../components/cn";

export type StatusTone = "success" | "warning" | "danger" | "neutral" | "info";

const TONE_STYLES: Record<StatusTone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-destructive-soft text-destructive",
  neutral: "bg-neutral-badge text-neutral-badge-fg",
  info: "bg-primary-soft text-primary-soft-fg",
};

interface StatusPillProps {
  tone: StatusTone;
  children: string;
  className?: string | undefined;
}

export function StatusPill({ tone, children, className }: StatusPillProps) {
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex h-[22px] items-center rounded-badge px-2 text-label whitespace-nowrap",
        TONE_STYLES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
