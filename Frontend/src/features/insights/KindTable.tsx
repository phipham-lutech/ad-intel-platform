import { useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { cn } from "../../components/cn";
import { DataTable } from "../../components/DataTable";
import { filtersToSearch } from "../../components/filters";
import { formatPercent, formatUsd } from "../../components/format";
import { PendingValue } from "../../components/PendingValue";
import { valueLabel } from "../attribute-intel/labels";
import { HOOK_ATTRIBUTE, metricNumber } from "../attribute-intel/model";
import { CreativeThumb } from "../creatives/components/CreativeThumb";

import { gapOf, isThin } from "./costModel";

import type { DataTableColumn } from "../../components/DataTable";
import type { FilterState } from "../../components/filters";
import type { CreativeCost, CreativeCostGroup } from "../attribute-intel/model";

const VERDICT_TONE: Record<CreativeCostGroup["verdict"], string> = {
  cheaper: "font-semibold text-success",
  similar: "text-foreground-muted",
  pricier: "font-semibold text-destructive",
  too_few: "text-foreground-muted",
};

interface KindTableProps {
  data: CreativeCost;
  filters: FilterState;
  platformName: string;
}

function VerdictCell({ group }: { group: CreativeCostGroup }) {
  const { t } = useTranslation("insights");
  const gap = gapOf(group.ratio);
  let text = t("kinds.verdict.similar");
  if (group.verdict === "too_few") text = t("kinds.verdict.too_few");
  else if (gap === null) text = t("kinds.verdict.noInstall");
  else if (group.verdict === "cheaper") text = t("kinds.verdict.cheaper", { percent: formatPercent(-gap, 0) });
  else if (group.verdict === "pricier") text = t("kinds.verdict.pricier", { percent: formatPercent(gap, 0) });
  return <span className={cn("whitespace-nowrap", VERDICT_TONE[group.verdict])}>{text}</span>;
}

export function KindTable({ data, filters, platformName }: KindTableProps) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("creatives");
  const { t: ta } = useTranslation("attributeIntel");
  const navigate = useNavigate();
  const [showThin, setShowThin] = useState(false);

  const ready = data.groups.filter((group) => !isThin(group));
  const thin = data.groups.length - ready.length;
  const rows = showThin ? data.groups : ready;

  const columns = useMemo((): DataTableColumn<CreativeCostGroup>[] => {
    const nameOf = (attribute: string): string => tc(`attributes.names.${attribute}`, { defaultValue: attribute });
    return [
      {
        id: "kind",
        header: t("kinds.column.kind"),
        grow: true,
        sticky: true,
        cell: (group) => (
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate font-medium">{valueLabel(ta, group.attribute, group.value)}</span>
            <span className="truncate text-caption text-foreground-muted">{nameOf(group.attribute)}</span>
          </span>
        ),
      },
      {
        id: "verdict",
        header: t("kinds.column.verdict"),
        headerTip: t("kinds.columnTip.verdict", { minCreatives: data.min_creatives }),
        cell: (group) => <VerdictCell group={group} />,
      },
      {
        id: "cpi",
        header: t("kinds.column.cpi"),
        headerTip: t("kinds.columnTip.cpi", { platform: platformName }),
        align: "right",
        cell: (group) => (
          <PendingValue
            value={metricNumber(group.platform_cpi)}
            format={(value) => formatUsd(value, 2)}
            reason={t("kinds.noInstallReason", { platform: platformName })}
          />
        ),
      },
      {
        id: "cheaper",
        header: t("kinds.column.cheaper"),
        headerTip: t("kinds.columnTip.cheaper"),
        align: "right",
        cell: (group) => t("kinds.cheaperOf", { cheaper: group.cheaper, creatives: group.creatives }),
      },
      {
        id: "spend",
        header: t("kinds.column.spend"),
        align: "right",
        cell: (group) => formatUsd(group.spend_usd),
      },
      {
        id: "samples",
        header: t("kinds.column.samples"),
        headerTip: t("kinds.columnTip.samples"),
        cell: (group) => (
          <span className="flex gap-1">
            {group.samples.map((sample) => (
              <CreativeThumb key={`${sample.id}:${sample.thumbnail_url ?? ""}`} src={sample.thumbnail_url} size="sm" />
            ))}
          </span>
        ),
      },
    ];
  }, [t, tc, ta, data.min_creatives, platformName]);

  return (
    <div className="flex flex-col items-start gap-2">
      {rows.length === 0 ? null : (
        <DataTable
          className="w-full"
          caption={t("kinds.tableCaption", { platform: platformName })}
          columns={columns}
          rows={rows}
          getRowId={(group) => `${group.attribute}:${group.value}`}
          onRowClick={(group) => {
            void navigate({
              to: "/creatives",
              search: {
                ...filtersToSearch(filters, null),
                attribute: group.attribute,
                attribute_value: group.value,
              },
            });
          }}
          isRowClickable={(group) => group.attribute !== HOOK_ATTRIBUTE}
        />
      )}
      {thin === 0 ? null : (
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={showThin}
          onClick={() => {
            setShowThin(!showThin);
          }}
        >
          {showThin ? t("kinds.hideThin") : t("kinds.showThin", { count: thin, minCreatives: data.min_creatives })}
        </Button>
      )}
    </div>
  );
}
