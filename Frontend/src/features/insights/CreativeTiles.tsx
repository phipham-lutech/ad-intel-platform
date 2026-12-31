import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { filtersToSearch } from "../../components/filters";
import { formatInteger, formatUsd } from "../../components/format";
import { metricNumber } from "../attribute-intel/model";
import { CreativeThumb } from "../creatives/components/CreativeThumb";

import type { FilterState } from "../../components/filters";
import type { CreativeCostItem } from "../attribute-intel/model";

interface CreativeTilesProps {
  label: string;
  creatives: readonly CreativeCostItem[];
  filters: FilterState;
}

export function CreativeTiles({ label, creatives, filters }: CreativeTilesProps) {
  const { t } = useTranslation("insights");
  return (
    <ul
      aria-label={label}
      className="grid grid-cols-2 gap-x-3 gap-y-4 @2xl:grid-cols-[repeat(auto-fill,minmax(8.5rem,10rem))]"
    >
      {creatives.map((creative) => {
        const cpi = metricNumber(creative.platform_cpi);
        const installs = metricNumber(creative.platform_installs);
        return (
          <li key={creative.id} className="min-w-0">
            <Link
              to="/creatives/$creativeId"
              params={{ creativeId: creative.id }}
              search={filtersToSearch(filters, null)}
              aria-label={t("kinds.tiles.open", { name: creative.display_name })}
              className="group flex flex-col gap-1 rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <CreativeThumb
                key={creative.thumbnail_url}
                src={creative.thumbnail_url}
                size="fill"
                className="aspect-[4/5] rounded-control"
              />
              <span
                className="mt-0.5 truncate text-label font-medium group-hover:text-primary"
                title={creative.display_name}
              >
                {creative.display_name}
              </span>
              <span className="text-table font-semibold tabular-nums">
                {t("kinds.tiles.cpi", { cpi: cpi === null ? "—" : formatUsd(cpi, 2) })}
              </span>
              <span className="truncate text-caption text-foreground-muted tabular-nums">
                {t("kinds.tiles.volume", {
                  installs: installs === null ? "—" : formatInteger(installs),
                  spend: formatUsd(creative.spend_usd),
                })}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
