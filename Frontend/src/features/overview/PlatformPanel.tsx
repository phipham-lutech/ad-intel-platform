import { useTranslation } from "react-i18next";

import { ChartPanel } from "../../components/ChartPanel";
import { formatPercent, formatUsd } from "../../components/format";
import { platformColor, usePlatformName } from "../campaigns/display";

import type { Schemas } from "../../api/client";
import type { PanelStatus } from "../../components/ChartPanel";

interface PlatformPanelProps {
  platforms: readonly Schemas["PlatformSpend"][];
  status: PanelStatus;
  onRetry: () => void;
}

export function PlatformPanel({ platforms, status, onRetry }: PlatformPanelProps) {
  const { t } = useTranslation("overview");
  const nameOf = usePlatformName();
  const total = platforms.reduce((sum, item) => sum + Number(item.spend), 0);
  const sorted = [...platforms].sort((a, b) => Number(b.spend) - Number(a.spend));
  return (
    <ChartPanel
      title={t("platform.title")}
      status={status === "ready" && (sorted.length === 0 || total <= 0) ? "empty" : status}
      onRetry={onRetry}
      height={300}
    >
      <ul aria-label={t("platform.list")} className="flex flex-col gap-4">
        {sorted.map((item) => {
          const share = total > 0 ? Number(item.spend) / total : 0;
          return (
            <li key={item.platform} className="grid grid-cols-[84px_1fr_auto] items-center gap-3 text-table">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full"
                  style={{ background: platformColor(item.platform) }}
                />
                {nameOf(item.platform)}
              </span>
              <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-surface-muted">
                <span
                  className="block h-full rounded-full"
                  style={{ width: `${String(Math.round(share * 100))}%`, background: platformColor(item.platform) }}
                />
              </span>
              <span className="num text-right">
                {formatUsd(item.spend)}
                <span className="ml-1.5 text-caption text-foreground-muted">{formatPercent(share)}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </ChartPanel>
  );
}
