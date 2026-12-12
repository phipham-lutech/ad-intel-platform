import { useTranslation } from "react-i18next";

import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { formatPercent, formatUsd } from "../../../components/format";
import { LabelBadge } from "../../../components/LabelBadge";
import { Panel } from "../../../components/Panel";
import { PendingValue } from "../../../components/PendingValue";
import { MetricCell } from "../display";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

export function CreativesPanel({ creatives }: { creatives: readonly Schemas["CreativeRow"][] }) {
  const { t } = useTranslation("campaigns");

  const columns: DataTableColumn<Schemas["CreativeRow"]>[] = [
    {
      id: "name",
      header: t("detail.creativeName"),
      cell: (row) => (
        <span title={row.display_name} className="block max-w-[180px] xl:max-w-[260px] truncate font-medium">
          {row.display_name}
        </span>
      ),
    },
    { id: "spend", header: t("detail.creativeSpend"), align: "right", cell: (row) => formatUsd(row.spend) },
    {
      id: "hook",
      header: t("detail.creativeHook"),
      align: "right",
      cell: (row) => <MetricCell metric={row.hook_rate} format={(value) => formatPercent(value)} />,
    },
    {
      id: "label",
      header: t("detail.creativeLabel"),
      cell: (row) =>
        row.label === null ? (
          <PendingValue value={null} />
        ) : (
          <LabelBadge label={row.label} platformOnly={row.platform_only} />
        ),
    },
  ];

  return (
    <Panel title={t("detail.creativesTitle")} bodyClassName="p-0">
      <DataTable
        caption={t("detail.creativesCaption")}
        columns={columns}
        rows={creatives}
        getRowId={(row) => row.id}
        emptyState={<EmptyState title={t("detail.creativesEmpty")} />}
      />
    </Panel>
  );
}
