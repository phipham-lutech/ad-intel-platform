import { Link } from "@tanstack/react-router";
import { ImageOff } from "lucide-react";
import { useTranslation } from "react-i18next";

import { filtersToSearch } from "../../components/filters";
import { formatPercent, formatUsd } from "../../components/format";
import { rankingLabel } from "../attribute-intel/labels";
import { decimal } from "../attribute-intel/model";

import type { FilterState } from "../../components/filters";
import type { RankingMetric, WinningPattern } from "../attribute-intel/model";

const MAX_TILES = 12;

const METRIC_FORMAT: Record<RankingMetric, (value: number) => string> = {
  roas: (value) => formatPercent(value, 0),
  spend: (value) => formatUsd(value),
  ipm: (value) => value.toFixed(1),
  ctr: (value) => formatPercent(value, 2),
  hook_rate: (value) => `${value.toFixed(1)}%`,
};

export function TopCreativeGrid({ pattern, filters }: { pattern: WinningPattern; filters: FilterState }) {
  const { t } = useTranslation("insights");
  const { t: ta } = useTranslation("attributeIntel");
  const tiles = pattern.top_creatives.slice(0, MAX_TILES);
  if (tiles.length === 0) {
    return <p className="text-label font-normal text-foreground-muted">{t("pattern.topCreatives.empty")}</p>;
  }
  const metricName = rankingLabel(ta, pattern.ranking);
  return (
    <ul
      aria-label={t("pattern.topCreatives.list", { metric: metricName })}
      className="grid grid-cols-2 gap-3 @2xl:grid-cols-[repeat(auto-fill,minmax(8.5rem,10rem))]"
    >
      {tiles.map((creative) => {
        const metric = decimal(creative.metric);
        return (
          <li key={creative.id} className="min-w-0">
            <Link
              to="/creatives/$creativeId"
              params={{ creativeId: creative.id }}
              search={filtersToSearch(filters, null)}
              aria-label={t("pattern.topCreatives.open", { name: creative.display_name })}
              className="group flex flex-col gap-1.5 rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <span className="flex aspect-[4/5] items-center justify-center overflow-hidden rounded-control bg-surface-muted">
                {creative.thumbnail_url === null ? (
                  <ImageOff aria-hidden="true" className="size-5 text-foreground-subtle" />
                ) : (
                  <img src={creative.thumbnail_url} alt="" loading="lazy" className="size-full object-cover" />
                )}
              </span>
              <span className="truncate text-label font-medium group-hover:text-primary" title={creative.display_name}>
                {creative.display_name}
              </span>
              <span className="flex items-baseline justify-between gap-2 text-caption text-foreground-muted">
                <span className="num !text-left font-medium text-foreground">
                  {`${metricName} ${metric === null ? "—" : METRIC_FORMAT[pattern.ranking](metric)}`}
                </span>
                <span className="num">{t("pattern.topCreatives.spend", { spend: formatUsd(creative.spend_usd) })}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
