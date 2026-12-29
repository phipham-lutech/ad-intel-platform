import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";
import { cn } from "./cn";
import { useReturnFocus } from "./useReturnFocus";

import type { ReactNode } from "react";

type DrawerSize = "default" | "wide";

interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  side?: "left" | "right" | undefined;
  flush?: boolean | undefined;
  headerHidden?: boolean | undefined;
  children?: ReactNode | undefined;
  footer?: ReactNode | undefined;
  className?: string | undefined;
  size?: DrawerSize | undefined;
  actions?: ReactNode | undefined;
  subheader?: ReactNode | undefined;
  focusContentOnOpen?: boolean | undefined;
  bodyClassName?: string | undefined;
}

const SIZE_STYLES: Record<DrawerSize, string> = {
  default: "w-[min(560px,calc(100vw-24px))]",
  wide: "w-[min(1120px,calc(100vw-24px))]",
};

const SLIDE_STYLES = {
  right:
    "inset-y-3 right-3 rounded-sheet max-sm:inset-0 max-sm:w-full max-sm:rounded-none motion-safe:data-[state=open]:animate-drawer-in-right motion-safe:data-[state=closed]:animate-drawer-out-right",
  left: "inset-y-0 left-0 motion-safe:data-[state=open]:animate-drawer-in-left motion-safe:data-[state=closed]:animate-drawer-out-left",
} as const;

export function Drawer({
  open,
  onOpenChange,
  title,
  side = "right",
  flush = false,
  headerHidden = false,
  children,
  footer,
  className,
  size = "default",
  actions,
  subheader,
  focusContentOnOpen = false,
  bodyClassName,
}: DrawerProps) {
  const { t } = useTranslation("components");
  const returnFocus = useReturnFocus();
  const wide = size === "wide";
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-foreground/38 motion-safe:data-[state=closed]:animate-overlay-out motion-safe:data-[state=open]:animate-overlay-in" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          {...returnFocus}
          onOpenAutoFocus={(event) => {
            returnFocus.onOpenAutoFocus();
            if (!focusContentOnOpen) return;
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
          }}
          data-side={side}
          className={cn(
            "fixed z-[91] flex flex-col overflow-hidden bg-surface shadow-dialog outline-none",
            SIZE_STYLES[size],
            SLIDE_STYLES[side],
            className,
          )}
        >
          {headerHidden ? (
            <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          ) : (
            <div
              className={cn(
                "flex shrink-0 gap-2 border-b border-border px-6 max-sm:px-4",
                subheader ? "flex-col gap-2 py-4" : "min-h-16 items-center",
              )}
            >
              <div className={cn("flex w-full min-w-0 gap-2", wide ? "items-start" : "items-center")}>
                <DialogPrimitive.Title
                  className={cn("min-w-0 text-[18px] leading-6 font-bold", wide && "line-clamp-2 pt-1.5 wrap-anywhere")}
                >
                  {title}
                </DialogPrimitive.Title>
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  {actions}
                  <DialogPrimitive.Close asChild>
                    <Button variant="ghost" iconOnly aria-label={t("overlay.close")}>
                      <X aria-hidden="true" className="size-4" />
                    </Button>
                  </DialogPrimitive.Close>
                </div>
              </div>
              {subheader}
            </div>
          )}
          <div className={cn("min-h-0 flex-1 overflow-y-auto", flush ? "p-0" : "px-6 py-5 max-sm:px-4", bodyClassName)}>
            {children}
          </div>
          {footer ? (
            <div className="flex shrink-0 justify-end gap-2 border-t border-border px-6 py-3.5 max-sm:px-4">
              {footer}
            </div>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
