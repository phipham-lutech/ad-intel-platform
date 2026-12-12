import { useState } from "react";

import { DataTable } from "../../../components/DataTable";
import { DEFAULT_FILTERS } from "../../../components/filters";
import { formatPercent, formatUsd } from "../../../components/format";
import { GateChecklist } from "../../../components/GateChecklist";
import { LabelBadge, LABELS } from "../../../components/LabelBadge";
import { PendingValue } from "../../../components/PendingValue";
import { ScoreBar } from "../../../components/ScoreBar";
import { Tabs } from "../../../components/Tabs";
import { useToast } from "../../../components/Toast";
import { metricValue, toGateResults, toScore } from "../../adapters";
import { useCampaigns } from "../../api";
import { GallerySectionFrame, State } from "../gallery";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn, DataTableSort } from "../../../components/DataTable";

type CampaignRow = Schemas["CampaignRow"];
type CampaignSort = Schemas["CampaignSort"];

const PAGE_SIZE = 6;
const PLATFORM_NAMES: Record<string, string> = { meta: "Meta", google: "Google", tiktok: "TikTok" };
const SORTABLE: Record<string, CampaignSort> = { spend: "spend", cpi: "cpi", roasD7: "roas_d7", score: "score" };

const COLUMNS: DataTableColumn<CampaignRow>[] = [
  {
    id: "name",
    header: "Campaign",
    sticky: true,
    className: "max-w-[260px]",
    cell: (row) => (
      <div className="min-w-0">
        <div className="truncate font-medium" title={row.name}>
          {row.name}
        </div>
        <div className="text-caption text-foreground-muted">{`${row.app_name ?? "—"} · ${row.os === "ios" ? "iOS" : "Android"}`}</div>
      </div>
    ),
  },
  {
    id: "label",
    header: "Label",
    cell: (row) =>
      row.label === null ? (
        <PendingValue value={null} reason="Chưa đánh giá" />
      ) : (
        <LabelBadge label={row.label} platformOnly={row.platform_only} />
      ),
  },
  {
    id: "platform",
    header: "Nền tảng",
    cell: (row) => (
      <span className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="size-2 rounded-[2px]"
          style={{ background: `var(--platform-${row.platform})` }}
        />
        {PLATFORM_NAMES[row.platform] ?? row.platform}
      </span>
    ),
  },
  { id: "spend", header: "Spend", align: "right", sortable: true, cell: (row) => formatUsd(row.spend) },
  {
    id: "cpi",
    header: "CPI",
    align: "right",
    sortable: true,
    cell: (row) => (
      <PendingValue value={metricValue(row.cpi)} format={(v) => formatUsd(v, 2)} reason="Cần Attributed Installs" />
    ),
  },
  {
    id: "roasD7",
    header: "ROAS D7",
    align: "right",
    sortable: true,
    cell: (row) => (
      <PendingValue value={metricValue(row.roas_d7)} format={(v) => formatPercent(v)} reason="Cohort chưa đủ D7" />
    ),
  },
  { id: "score", header: "Score", sortable: true, cell: (row) => <ScoreBar score={toScore(row.score)} /> },
  {
    id: "gates",
    header: "Gates",
    headerTip: "Days · Spend · Installs · Trust · Stability",
    cell: (row) => <GateChecklist gates={toGateResults(row.gates)} />,
  },
];

const TAB_VALUES = ["all", ...LABELS] as const;
const toLabel = (value: string): Schemas["Label"] | undefined => LABELS.find((label) => label === value);

function LiveCampaignTable() {
  const { toast } = useToast();
  const [tab, setTab] = useState<string>("all");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const page = cursors.length - 1;
  const sortKey = sort ? SORTABLE[sort.columnId] : undefined;
  const query = useCampaigns(DEFAULT_FILTERS, {
    label: toLabel(tab),
    sort: sortKey,
    order: sort?.direction,
    cursor: cursors[page],
    limit: PAGE_SIZE,
  });
  const data = query.data;
  const resetPaging = (): void => {
    setCursors([undefined]);
    setSelected(new Set());
  };
  const tabs = TAB_VALUES.map((value) => ({ value, label: value === "all" ? "Tất cả" : value }));
  const rows = data?.items ?? [];

  return (
    <div className="rounded-panel border border-border">
      <Tabs
        items={tabs}
        value={tab}
        onValueChange={(next) => {
          setTab(next);
          resetPaging();
        }}
        ariaLabel="Label"
      />
      <DataTable
        caption="Campaigns"
        columns={COLUMNS}
        rows={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.name}
        status={query.isError ? "error" : data ? "ready" : "loading"}
        skeletonRows={PAGE_SIZE}
        sort={sort}
        onSortChange={(next) => {
          setSort(next);
          resetPaging();
        }}
        onRowClick={(row) => {
          toast({ message: row.name, kind: "info" });
        }}
        selection={{ selectedIds: selected, onChange: setSelected }}
        onRetry={() => {
          void query.refetch();
        }}
        pagination={{
          from: page * PAGE_SIZE + (rows.length > 0 ? 1 : 0),
          to: page * PAGE_SIZE + rows.length,
          hasPrevious: page > 0,
          hasNext: data?.next_cursor != null,
          onPrevious: () => {
            setCursors((current) => current.slice(0, -1));
          },
          onNext: () => {
            const next = data?.next_cursor;
            if (next) setCursors((current) => [...current, next]);
          },
        }}
      />
    </div>
  );
}

export function DataTableSection() {
  const { toast } = useToast();
  return (
    <GallerySectionFrame
      id="datatable"
      title="DataTable"
      note="Sticky header and name column, right-aligned tabular numbers, server sort and cursor paging."
    >
      <State label="Ready (mock API)">
        <LiveCampaignTable />
      </State>
      <State label="Loading">
        <div className="rounded-panel border border-border">
          <DataTable
            caption="Campaigns loading"
            columns={COLUMNS}
            rows={[]}
            getRowId={(row) => row.id}
            status="loading"
            skeletonRows={3}
          />
        </div>
      </State>
      <State label="Empty">
        <div className="rounded-panel border border-border">
          <DataTable caption="Campaigns empty" columns={COLUMNS} rows={[]} getRowId={(row) => row.id} />
        </div>
      </State>
      <State label="Error">
        <div className="rounded-panel border border-border">
          <DataTable
            caption="Campaigns error"
            columns={COLUMNS}
            rows={[]}
            getRowId={(row) => row.id}
            status="error"
            onRetry={() => {
              toast({ message: "Đang thử lại", kind: "info" });
            }}
          />
        </div>
      </State>
    </GallerySectionFrame>
  );
}
