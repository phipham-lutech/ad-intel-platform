import { ChevronDown } from "lucide-react";
import { useId } from "react";

import { cn } from "./cn";

import type { ReactNode } from "react";

export interface AccordionState {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface AccordionPanelProps extends AccordionState {
  id?: string | undefined;
  title: string;
  badge?: ReactNode | undefined;
  busy?: boolean | undefined;
  children: ReactNode;
  bodyClassName?: string | undefined;
  className?: string | undefined;
}

// A page section that folds to its header. The badge stays visible, so a closed section still says what it holds.
export function AccordionPanel({
  id,
  title,
  badge,
  busy = false,
  open,
  onOpenChange,
  children,
  bodyClassName,
  className,
}: AccordionPanelProps) {
  const titleId = useId();
  const bodyId = useId();
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      aria-busy={busy || undefined}
      className={cn("min-w-0 scroll-mt-[var(--sticky-top)] border-b border-border", className)}
    >
      <header className="group/accordion relative -mx-2 flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 rounded-control px-2 py-2 hover:bg-wash">
        <h2 id={titleId} className="text-section">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => {
              onOpenChange(!open);
            }}
            className="flex cursor-pointer items-center gap-2 text-left after:absolute after:inset-0 after:rounded-control"
          >
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0 text-foreground-muted motion-safe:transition-transform",
                !open && "-rotate-90",
              )}
            />
            {title}
          </button>
        </h2>
        {badge}
      </header>
      <div id={bodyId} hidden={!open} className={cn("pt-2 pb-6", open && bodyClassName)}>
        {open ? children : null}
      </div>
    </section>
  );
}
