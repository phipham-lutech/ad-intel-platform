import { useState } from "react";

import { DataTable } from "../../../components/DataTable";
import { DEFAULT_FILTERS } from "../../../components/filters";
import { formatInteger, formatPercent, formatUsd } from "../../../components/format";
import { GateChecklist } from "../../../components/GateChecklist";
import { LabelBadge, LABELS } from "../../../components/LabelBadge";
import { PendingValue } from "../../../components/PendingValue";
import { ScoreBar } from "../../../components/ScoreBar";
import { Tabs } from "../../../components/Tabs";
import { useToast } from "../../../components/Toast";
import { TrustDot } from "../../../components/TrustDot";
import { useCampaigns } from "../../api";
import { GallerySectionFrame, State } from "../gallery";

import type { DataTableColumn, DataTableSort } from "../../../components/DataTable";
import type { GateResult } from "../../../components/GateChecklist";
import type { CampaignRowDto, CampaignSortKey, GateResultDto, LabelValue, Platform } from "../../mocks/contract";

const PAGE_SIZE = 6;
const PLATFORM_NAMES: Record<Platform, string> = { meta: "Meta", google: "Google", tiktok: "TikTok" };
const SORTABLE: readonly CampaignSortKey[] = ["spend", "installs", "cpi", "roasD7", "linkCtr", "score", "dataTrust"];

const toGateResults = (gates: readonly GateResultDto[]): GateResult[] =>
  gates.map((gate) => ({
    key: gate.key,
    status: gate.status,
    ...(gate.actual === null ? {} : { actual: gate.actual }),
    ...(gate.threshold === null ? {} : { threshold: gate.threshold }),
  }));

const toSortKey = (id: string): CampaignSortKey | undefined => SORTABLE.find((key) => key === id);

const COLUMNS: DataTableColumn<CampaignRowDto>[] = [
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
        <div className="text-caption text-foreground-muted">{`${row.appId} · ${row.os === "ios" ? "iOS" : "Android"} · ${String(row.activeDays)} ngày`}</div>
      </div>
    ),
  },
  { id: "label", header: "Label", cell: (row) => <LabelBadge label={row.label} /> },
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
        {PLATFORM_NAMES[row.platform]}
      </span>
    ),
  },
  { id: "spend", header: "Spend", align: "right", sortable: true, cell: (row) => formatUsd(row.spend) },
  {
    id: "installs",
    header: "Installs",
    align: "right",
    sortable: true,
    headerTip: "Attributed Installs · Adjust",
    cell: (row) => <PendingValue value={row.installs} format={formatInteger} reason="Adjust chưa trả số liệu" />,
  },
  {
    id: "cpi",
    header: "CPI",
    align: "right",
    sortable: true,
    cell: (row) => <PendingValue value={row.cpi} format={(v) => formatUsd(v, 2)} reason="Cần Attributed Installs" />,
  },
  {
    id: "roasD7",
    header: "ROAS D7",
    align: "right",
    sortable: true,
    cell: (row) => <PendingValue value={row.roasD7} format={(v) => formatPercent(v)} reason="Cohort chưa đủ D7" />,
  },
  { id: "score", header: "Score", sortable: true, cell: (row) => <ScoreBar score={row.score} /> },
  {
    id: "gates",
    header: "Gates",
    headerTip: "Days · Spend · Installs · Trust · Stability",
    cell: (row) => <GateChecklist gates={toGateResults(row.gates)} />,
  },
  {
    id: "dataTrust",
    header: "Trust",
    align: "right",
    sortable: true,
    headerTip: "Data Trust",
    cell: (row) => <TrustDot value={row.dataTrust} />,
  },
];

const TAB_VALUES = ["all", ...LABELS] as const;
const toLabel = (value: string): LabelValue | undefined => LABELS.find((label) => label === value);

function LiveCampaignTable() {
  const { toast } = useToast();
  const [tab, setTab] = useState<string>("all");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const page = cursors.length - 1;
  const sortKey = sort ? toSortKey(sort.columnId) : undefined;
  const query = useCampaigns(DEFAULT_FILTERS, {
    label: toLabel(tab),
    sort: sortKey,
    dir: sort?.direction,
    cursor: cursors[page],
    limit: PAGE_SIZE,
  });
  const data = query.data;
  const resetPaging = (): void => {
    setCursors([undefined]);
    setSelected(new Set());
  };
  const counts = data?.labelCounts;
  const total = counts ? Object.values(counts).reduce((sum, count) => sum + count, 0) : undefined;
  const tabs = TAB_VALUES.map((value) => ({
    value,
    label: value === "all" ? "Tất cả" : value,
    count: value === "all" ? total : counts?.[value],
  }));
  const rows = data?.rows ?? [];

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
          total: data?.total,
          hasPrevious: page > 0,
          hasNext: data?.nextCursor != null,
          onPrevious: () => {
            setCursors((current) => current.slice(0, -1));
          },
          onNext: () => {
            const next = data?.nextCursor;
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
