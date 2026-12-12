import { useTranslation } from "react-i18next";

import { toScore } from "../../../app/adapters";
import { cn } from "../../../components/cn";
import { formatUsd } from "../../../components/format";
import { ScoreBar } from "../../../components/ScoreBar";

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
    <ul aria-label={t("list.gridLabel")} className="grid grid-cols-2 gap-3 p-4 xl:grid-cols-4 2xl:grid-cols-5">
      {rows.map((row) => {
        const selected = selectedIds.has(row.id);
        return (
          <li
            key={row.id}
            className={cn(
              "relative flex min-w-0 flex-col gap-2 rounded-panel border bg-surface p-2.5",
              selected ? "border-primary bg-primary-soft" : "border-border hover:border-border-strong",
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
                className="absolute top-4 left-4 size-4 accent-primary"
              />
            ) : null}
            <div className="flex flex-wrap items-center gap-1.5">
              <CreativeLabel row={row} />
            </div>
            <div className="flex items-center justify-between gap-2 text-table">
              <span className="num">{formatUsd(row.spend)}</span>
              <ScoreBar score={toScore(row.score)} />
            </div>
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
