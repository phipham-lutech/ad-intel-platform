import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { credentialReason } from "../settings/connections/credentialReason";

import { formatRetryTime } from "./model";

import type { KeyUsage } from "./key-usage";
import type { TFunction } from "i18next";

const STATUS_DOT: Record<KeyUsage["status"], string> = {
  active: "bg-success",
  cooling: "bg-warning",
  error: "bg-destructive",
  disabled: "bg-neutral-badge border border-border-strong",
  inactive: "bg-neutral-badge border border-border-strong",
};

const failing = (key: KeyUsage): boolean => key.status === "error" || key.status === "cooling";

const aiReason = (t: TFunction, code: string): string | null =>
  t(`llmKeys.errorCode.${code}`, { ns: "settingsConnections", defaultValue: "" }) || null;

// What went wrong with the key and what to do about it, or null while it works or is switched off.
export const keyReason = (t: TFunction, key: KeyUsage): string | null => {
  if (!failing(key) || key.last_error_code === null) return null;
  const known = key.type === "ai" ? aiReason(t, key.last_error_code) : credentialReason(t, key.last_error_code);
  return known ?? t("keys.errorCode", { ns: "data-health", code: key.last_error_code });
};

interface KeyStatusProps {
  item: KeyUsage;
  now: number;
  // Drops the notes on a narrow screen, where they would push the counts out of view.
  compact?: boolean | undefined;
}

export function KeyStatus({ item, now, compact = false }: KeyStatusProps) {
  const { t } = useTranslation("data-health");
  // The advice for a platform key is a paragraph, so a row shows its code and the drawer shows the text.
  const code =
    item.type === "ai"
      ? keyReason(t, item)
      : failing(item) && item.last_error_code !== null
        ? t("keys.errorCode", { code: item.last_error_code })
        : null;
  const until =
    item.cooldown_until === null
      ? null
      : t("keys.coolingUntil", { time: formatRetryTime(Date.parse(item.cooldown_until), now) });
  const notes = [until, code].filter((note) => note !== null);
  return (
    <span className="inline-flex flex-col items-start">
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span aria-hidden="true" className={cn("size-2 rounded-badge", STATUS_DOT[item.status])} />
        {t(`keys.status.${item.status}`)}
      </span>
      {notes.length === 0 ? null : (
        <span className={cn("text-caption whitespace-nowrap text-foreground-muted", compact && "max-sm:hidden")}>
          {notes.join(" · ")}
        </span>
      )}
    </span>
  );
}
