import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";
import { cn } from "./cn";

import type { ReactNode } from "react";

export type ToastKind = "info" | "success" | "error";

export interface ToastInput {
  message: string;
  kind?: ToastKind;
  durationMs?: number;
}

interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
  durationMs: number;
}

interface ToastApi {
  toast: (input: ToastInput) => void;
  dismiss: (id: number) => void;
}

const DEFAULT_DURATION_MS: Record<ToastKind, number> = { info: 4000, success: 4000, error: 10000 };

const ToastContext = createContext<ToastApi | null>(null);

export const useToast = (): ToastApi => {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used within ToastProvider");
  return api;
};

const KIND_ICON = { info: Info, success: CircleCheck, error: CircleAlert } as const;

const KIND_STYLES: Record<ToastKind, string> = {
  info: "bg-foreground text-white",
  success: "bg-foreground text-white",
  error: "bg-destructive text-white",
};

const ICON_STYLES: Record<ToastKind, string> = {
  info: "text-accent-light",
  success: "text-accent-light",
  error: "text-white",
};

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  const { t } = useTranslation("components");
  const [paused, setPaused] = useState(false);
  const Icon = KIND_ICON[item.kind];

  useEffect(() => {
    if (paused) return undefined;
    const timer = setTimeout(() => {
      onDismiss(item.id);
    }, item.durationMs);
    return () => {
      clearTimeout(timer);
    };
  }, [paused, item.id, item.durationMs, onDismiss]);

  return (
    <div
      role={item.kind === "error" ? "alert" : "status"}
      onPointerEnter={() => {
        setPaused(true);
      }}
      onPointerLeave={() => {
        setPaused(false);
      }}
      onFocus={() => {
        setPaused(true);
      }}
      onBlur={() => {
        setPaused(false);
      }}
      className={cn(
        "pointer-events-auto flex max-w-sm items-center gap-2 rounded-control py-2.5 pr-1.5 pl-3.5 text-table shadow-dialog",
        KIND_STYLES[item.kind],
      )}
    >
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", ICON_STYLES[item.kind])} />
      <span>{item.message}</span>
      <Button
        variant="ghost"
        iconOnly
        aria-label={t("toast.dismiss")}
        onClick={() => {
          onDismiss(item.id);
        }}
        className="size-6 text-white hover:bg-white/15 hover:text-white"
      >
        <X aria-hidden="true" className="size-3.5" />
      </Button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback((input: ToastInput) => {
    const kind = input.kind ?? "info";
    const id = nextId.current;
    nextId.current += 1;
    setItems((current) => [
      ...current,
      { id, message: input.message, kind, durationMs: input.durationMs ?? DEFAULT_DURATION_MS[kind] },
    ]);
  }, []);

  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed right-5 bottom-5 z-[100] flex flex-col items-end gap-2">
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}
