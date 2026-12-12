import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";
import { cn } from "./cn";
import { useReturnFocus } from "./useReturnFocus";

import type { ReactNode } from "react";

interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  side?: "left" | "right" | undefined;
  flush?: boolean | undefined;
  children?: ReactNode | undefined;
  footer?: ReactNode | undefined;
  className?: string | undefined;
}

export function Drawer({
  open,
  onOpenChange,
  title,
  side = "right",
  flush = false,
  children,
  footer,
  className,
}: DrawerProps) {
  const { t } = useTranslation("components");
  const returnFocus = useReturnFocus();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-foreground/30" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          {...returnFocus}
          data-side={side}
          className={cn(
            "fixed inset-y-0 z-[91] flex w-[480px] max-w-full flex-col bg-surface shadow-dialog",
            side === "right" ? "right-0 border-l border-border" : "left-0 border-r border-border",
            className,
          )}
        >
          <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
            <DialogPrimitive.Title className="text-section">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" iconOnly aria-label={t("overlay.close")} className="ml-auto">
                <X aria-hidden="true" className="size-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <div className={cn("min-h-0 flex-1 overflow-y-auto", flush ? "p-0" : "p-4")}>{children}</div>
          {footer ? <div className="flex shrink-0 justify-end gap-2 border-t border-border p-4">{footer}</div> : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
