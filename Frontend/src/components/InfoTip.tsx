import { Info } from "lucide-react";
import { useState } from "react";

import { cn } from "./cn";
import { Tooltip } from "./Tooltip";

import type { ReactNode } from "react";

interface InfoTipProps {
  label: string;
  content: ReactNode;
  side?: "top" | "right" | "bottom" | "left" | undefined;
  className?: string | undefined;
}

export function InfoTip({ label, content, side, className }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip content={content} side={side} open={open} onOpenChange={setOpen}>
      <button
        type="button"
        aria-label={label}
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
        className={cn(
          "grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-foreground-subtle",
          "hover:bg-surface-muted hover:text-foreground",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
          open && "text-foreground",
          className,
        )}
      >
        <Info aria-hidden="true" className="size-3.5" />
      </button>
    </Tooltip>
  );
}
