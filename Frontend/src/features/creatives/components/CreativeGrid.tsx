import { useTranslation } from "react-i18next";

import { toScore } from "../../../app/adapters";
import { cn } from "../../../components/cn";
import { formatUsd } from "../../../components/format";
import { ScoreBar } from "../../../components/ScoreBar";
import { fmt, MetricText } from "../display";

import { AttributeChips } from "./AttributeChips";
import { CreativeLabel, PlatformList } from "./CreativeColumns";
import { CreativeThumb } from "./CreativeThumb";

import type { CreativeRow } from "./CreativeColumns";

interface CreativeGridProps {
  rows: readonly CreativeRow[];
  selectedIds: ReadonlySet<string>;
  onToggle: (row: CreativeRow) => void;
  onOpen: (row: CreativeRow) => void;
  selectable: boolean;
}

export function CreativeGrid({ rows, selectedIds, onToggle, onOpen, selectable }: CreativeGridProps) {
  const { t } = useTranslation("creatives");
  const { t: tc } = useTranslation("components");
  return (
    <ul
      aria-label={t("list.gridLabel")}
      className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
    >
      {rows.map((row) => {
        const selected = selectedIds.has(row.id);
        return (
          <li
            key={row.id}
            className={cn(
              "relative flex min-w-0 flex-col gap-2.5 rounded-panel border bg-surface p-3",
              selected ? "border-primary bg-primary-soft" : "border-border hover:border-border-hover",
            )}
          >
            <button
              type="button"
              aria-label={t("list.openCreative", { name: row.display_name })}
              onClick={() => {
                onOpen(row);
              }}
              className="flex cursor-pointer flex-col gap-2 rounded-badge text-left"
            >
              <CreativeThumb src={row.thumbnail_url} size="fill" />
              <span className="block truncate text-table font-medium" title={row.display_name}>
                {row.display_name}
              </span>
            </button>
            {selectable ? (
              <input
                type="checkbox"
                aria-label={tc("table.selectRow", { name: row.display_name })}
                checked={selected}
                onChange={() => {
                  onToggle(row);
                }}
                className="absolute top-5 left-5 size-4 accent-primary"
              />
            ) : null}
            <div className="flex min-h-6 items-center">
              <CreativeLabel row={row} />
            </div>
            <div className="flex items-center justify-between gap-2 text-table">
              <span className="num font-semibold">{formatUsd(row.spend)}</span>
              <ScoreBar score={toScore(row.score)} />
            </div>
            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-label font-normal">
              <dt className="text-foreground-muted">{t("columns.impressions")}</dt>
              <dd className="num">
                <MetricText metric={row.impressions} format={fmt.integer} />
              </dd>
              <dt className="text-foreground-muted">{t("columns.ctr")}</dt>
              <dd className="num">
                <MetricText metric={row.ctr} format={fmt.ratio} />
              </dd>
              <dt className="text-foreground-muted">{t("columns.platformInstalls")}</dt>
              <dd className="num">
                <MetricText metric={row.platform_installs} format={fmt.integer} />
              </dd>
            </dl>
            <div className="text-caption text-foreground-muted">
              <PlatformList platforms={row.platforms} />
            </div>
            <AttributeChips attributes={row.attributes} />
          </li>
        );
      })}
    </ul>
  );
}
