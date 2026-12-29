import { CalendarDays, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";
import { cn } from "./cn";
import {
  countDays,
  formatRangeCaption,
  latestReportingDay,
  MAX_RANGE_DAYS,
  RANGE_VALUES,
  validateWindow,
} from "./filters";

import type { DateWindow, RangeFilter, RangePreset } from "./filters";
import type { KeyboardEvent } from "react";

export type DateRangeChange = { range: RangePreset } | { range: "custom"; window: DateWindow };

interface DateRangeFieldProps {
  range: RangeFilter;
  window: DateWindow;
  onChange: (next: DateRangeChange) => void;
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  now?: Date | undefined;
  className?: string | undefined;
}

const PANEL_WIDTH = 320;
const VIEWPORT_GUTTER = 16;

const DATE_INPUT = cn(
  "h-control w-full min-w-0 rounded-control border border-border-strong bg-surface px-2 text-table text-foreground",
  "hover:border-border-hover aria-[invalid=true]:border-destructive",
);

export function DateRangeField({ range, window, onChange, active, disabled, now, className }: DateRangeFieldProps) {
  const { t } = useTranslation("components");
  const panelId = useId();
  const errorId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [alignEnd, setAlignEnd] = useState(false);
  const [draft, setDraft] = useState<DateWindow>(window);

  const latest = latestReportingDay(now);
  const caption = formatRangeCaption(window);
  const summary = range === "custom" ? t("filters.rangeCustom") : t(`filters.range${range}`);
  const error = validateWindow(draft, latest);
  const showError = error !== null && error !== "required";

  useEffect(() => {
    if (!open) return;
    const target =
      panelRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
      panelRef.current?.querySelector<HTMLElement>("input");
    target?.focus();
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  const show = (): void => {
    const rect = triggerRef.current?.getBoundingClientRect();
    const viewport = document.documentElement.clientWidth;
    setAlignEnd(rect !== undefined && viewport > 0 && rect.left + PANEL_WIDTH > viewport - VIEWPORT_GUTTER);
    setDraft(window);
    setOpen(true);
  };

  const close = (): void => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const commit = (next: DateRangeChange): void => {
    onChange(next);
    close();
  };

  const onPanelKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
  };

  return (
    <div ref={rootRef} className={cn("relative inline-flex min-w-0", className)}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={t("filters.rangeTrigger", { label: summary, from: window.from, to: window.to })}
        onClick={() => {
          if (open) close();
          else show();
        }}
        className={cn(
          "inline-flex h-control w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-control border",
          "border-border-strong bg-surface pr-2.5 pl-3 text-table font-medium text-foreground hover:border-border-hover",
          "disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-muted disabled:text-foreground-subtle",
          active && "border-primary/50 bg-primary-soft text-primary-soft-fg hover:border-primary",
        )}
      >
        <CalendarDays aria-hidden="true" className="size-3.5 shrink-0 opacity-70" />
        {range === "custom" ? (
          <span className="num truncate !text-left">{caption}</span>
        ) : (
          <>
            <span className="truncate">{summary}</span>
            <span className="num hidden !text-left font-normal opacity-70 lg:inline">{caption}</span>
          </>
        )}
        <ChevronDown aria-hidden="true" className="ml-auto size-3.5 shrink-0 opacity-70" />
      </button>
      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={t("filters.range")}
          onKeyDown={onPanelKeyDown}
          style={{ width: PANEL_WIDTH }}
          className={cn(
            "absolute top-[calc(100%+4px)] z-[60] flex max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-panel border",
            "border-border bg-surface p-3 shadow-menu",
            alignEnd ? "right-0" : "left-0",
          )}
        >
          <div role="group" aria-label={t("filters.rangeQuick")} className="grid grid-cols-4 gap-1">
            {RANGE_VALUES.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-pressed={range === preset}
                onClick={() => {
                  commit({ range: preset });
                }}
                className={cn(
                  "h-8 cursor-pointer rounded-control border border-border text-table font-medium text-foreground",
                  "hover:border-border-hover hover:bg-surface-muted",
                  range === preset && "border-primary/50 bg-primary-soft text-primary-soft-fg hover:bg-primary-soft",
                )}
              >
                {t(`filters.range${preset}`)}
              </button>
            ))}
          </div>
          <form
            noValidate
            aria-label={t("filters.rangeCustom")}
            className="flex flex-col gap-2 border-t border-border pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (error === null) commit({ range: "custom", window: draft });
            }}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-label text-foreground">{t("filters.rangeCustom")}</span>
              {error === null ? (
                <span className="num text-caption text-foreground-muted">
                  {t("filters.rangeDays", { count: countDays(draft) })}
                </span>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex min-w-0 flex-col gap-1 text-caption text-foreground-muted">
                {t("filters.rangeFrom")}
                <input
                  type="date"
                  value={draft.from}
                  max={draft.to === "" ? latest : draft.to}
                  aria-invalid={error === "order" || error === "tooLong"}
                  aria-describedby={showError ? errorId : undefined}
                  onChange={(event) => {
                    setDraft({ ...draft, from: event.target.value });
                  }}
                  className={DATE_INPUT}
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-caption text-foreground-muted">
                {t("filters.rangeTo")}
                <input
                  type="date"
                  value={draft.to}
                  min={draft.from === "" ? undefined : draft.from}
                  max={latest}
                  aria-invalid={showError}
                  aria-describedby={showError ? errorId : undefined}
                  onChange={(event) => {
                    setDraft({ ...draft, to: event.target.value });
                  }}
                  className={DATE_INPUT}
                />
              </label>
            </div>
            <p
              id={errorId}
              aria-live="polite"
              className={cn("text-caption", showError ? "text-destructive" : "text-foreground-muted")}
            >
              {showError
                ? t(`filters.rangeError.${error}`, { max: MAX_RANGE_DAYS, latest, days: countDays(draft) })
                : t("filters.rangeHint", { max: MAX_RANGE_DAYS })}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                {t("overlay.cancel")}
              </Button>
              <Button type="submit" disabled={error !== null}>
                {t("filters.rangeApply")}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
