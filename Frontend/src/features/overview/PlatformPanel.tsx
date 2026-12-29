import { useTranslation } from "react-i18next";

import { formatPercent, formatUsd } from "../../components/format";
import { Skeleton } from "../../components/Skeleton";
import { platformColor, usePlatformName } from "../campaigns/display";

import { BLOCKS, splitBlocks } from "./platformBlocks";

import type { Schemas } from "../../api/client";
import type { PanelStatus } from "../../components/ChartPanel";

interface PlatformPanelProps {
  platforms: readonly Schemas["PlatformSpend"][];
  status: PanelStatus;
}

function PlatformSkeleton() {
  const { t } = useTranslation("common");
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-3">
      <span className="sr-only">{t("state.loading")}</span>
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-1/2" />
    </div>
  );
}

export function PlatformPanel({ platforms, status }: PlatformPanelProps) {
  const { t } = useTranslation("overview");
  const nameOf = usePlatformName();
  const total = platforms.reduce((sum, item) => sum + Number(item.spend), 0);
  const sorted = [...platforms]
    .sort((a, b) => Number(b.spend) - Number(a.spend))
    .map((item) => ({ ...item, share: total > 0 ? Number(item.spend) / total : 0 }));
  const blocks = splitBlocks(sorted.map((item) => item.share));
  const blockColors = sorted.flatMap((item, index) =>
    Array.from({ length: blocks[index] ?? 0 }, () => platformColor(item.platform)),
  );

  if (status === "loading") return <PlatformSkeleton />;
  // The KPI strip above already carries the error with its retry, and a Spend of $0.
  if (status === "error" || total <= 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <div
        aria-hidden="true"
        className="grid gap-px sm:gap-[3px]"
        style={{ gridTemplateColumns: `repeat(${String(BLOCKS)}, minmax(0, 1fr))` }}
      >
        {blockColors.map((color, index) => (
          <span key={index} data-testid="platform-block" className="h-5 rounded-block" style={{ background: color }} />
        ))}
      </div>
      <ul
        aria-label={t("platform.list")}
        className="flex flex-col gap-x-8 gap-y-2 text-table sm:flex-row sm:flex-wrap sm:justify-between"
      >
        {sorted.map((item) => (
          <li key={item.platform} className="flex items-center gap-3 max-sm:justify-between">
            <span className="inline-flex items-center gap-2 font-medium">
              <span
                aria-hidden="true"
                className="size-2 rounded-full"
                style={{ background: platformColor(item.platform) }}
              />
              {nameOf(item.platform)}
            </span>
            <span className="num text-right">
              <span className="font-semibold">{formatPercent(item.share)}</span>
              <span className="ml-1.5 text-foreground-muted">{formatUsd(item.spend)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
