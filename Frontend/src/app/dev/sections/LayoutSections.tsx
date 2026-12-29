import { Download } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../components/Button";
import { ChartPanel } from "../../../components/ChartPanel";
import { FilterBar } from "../../../components/FilterBar";
import { DEFAULT_FILTERS } from "../../../components/filters";
import { KpiStrip } from "../../../components/KpiStrip";
import { ListToolbar } from "../../../components/ListToolbar";
import { PaginationBar } from "../../../components/PaginationBar";
import { Panel } from "../../../components/Panel";
import { SelectField } from "../../../components/SelectField";
import { Tabs } from "../../../components/Tabs";
import { useToast } from "../../../components/Toast";
import { useMediaQuery } from "../../../components/useMediaQuery";
import { useApps, useOverview } from "../../api";
import { GallerySectionFrame, Row, State } from "../gallery";
import { MiniChart } from "../MiniChart";

import type { FilterState } from "../../../components/filters";
import type { KpiItem } from "../../../components/KpiStrip";
import type { Label } from "../../../components/LabelBadge";
import type { ReactNode } from "react";

const READY_KPIS: KpiItem[] = [
  {
    key: "spend",
    label: "Spend",
    value: "$412,860",
    tip: "Platform spend, USD, UTC+7",
    delta: { text: "8.4%", direction: "up", better: "higher" },
  },
  {
    key: "installs",
    label: "Installs",
    value: "286,104",
    tip: "Attributed Installs (Adjust)",
    delta: { text: "5.1%", direction: "up", better: "higher" },
  },
  {
    key: "cpi",
    label: "CPI",
    value: "$1.44",
    tip: "Spend / Attributed Installs",
    delta: { text: "3.2%", direction: "up", better: "lower" },
  },
  {
    key: "roasD7",
    label: "ROAS D7",
    value: "48.6%",
    tip: "Cohort revenue D7 / Spend",
    delta: { text: "1.9 pt", direction: "down", better: "higher" },
  },
  {
    key: "winners",
    label: "Winners",
    value: "37",
    tip: "Campaign + Creative label = winner",
    delta: { text: "4", direction: "up", better: "higher" },
  },
  { key: "dataTrust", label: "Data Trust", value: "93", tip: "0.5 Coverage + 0.3 Freshness + 0.2 Revision" },
];

const PENDING_KPIS: KpiItem[] = [
  { key: "spend", label: "Spend", value: "$12,480", delta: { text: "2.0%", direction: "up", better: "higher" } },
  { key: "installs", label: "Installs", value: null, pendingReason: "Adjust chưa trả số liệu" },
  { key: "cpi", label: "CPI", value: null, pendingReason: "Adjust chưa trả số liệu" },
  { key: "roasD7", label: "ROAS D7", value: "0.0%" },
  { key: "winners", label: "Winners", value: "0" },
  { key: "dataTrust", label: "Data Trust", value: "71" },
];

const LEGEND = [
  { label: "Spend", color: "var(--primary)" },
  { label: "ROAS D7", color: "var(--accent)" },
  { label: "Cohort chưa đủ D7", color: "var(--surface-muted)", dashed: true },
];

function ActiveBadge({ active }: { active: boolean }) {
  return active ? (
    <span className="ml-2 rounded-badge bg-primary-soft px-1.5 py-0.5 text-caption font-medium text-primary-soft-fg">
      Active now
    </span>
  ) : null;
}

function Described({ label, children }: { label: string; children: ReactNode }) {
  return (
    <State label={label}>
      <p className="text-table text-foreground-muted">{children}</p>
    </State>
  );
}

export function AppShellSection() {
  const wide = useMediaQuery("(min-width: 1280px)");
  const tablet = useMediaQuery("(min-width: 1024px) and (max-width: 1279.98px)");
  const narrow = useMediaQuery("(max-width: 1023.98px)");
  return (
    <GallerySectionFrame
      id="appshell"
      title="AppShell"
      note="This page is rendered inside the shell. Resize the window to see each state."
    >
      <Described label="Expanded">
        Sidebar 248px on the page background, content on one white sheet, at 1280px and wider.
        <ActiveBadge active={wide} />
      </Described>
      <Described label="Collapsed (manual)">
        Icon rail 64px from the toggle at the left of the header, at 1280px and wider.
      </Described>
      <Described label="Auto-collapsed 1024-1279">
        Icon rail with tooltips, no toggle.
        <ActiveBadge active={tablet} />
      </Described>
      <Described label="Drawer below 1024">
        Sidebar hidden; the menu button in the header opens it as a drawer.
        <ActiveBadge active={narrow} />
      </Described>
    </GallerySectionFrame>
  );
}

export function FilterBarSection() {
  const apps = useApps();
  const [value, setValue] = useState<FilterState>(DEFAULT_FILTERS);
  const options = apps.data ?? [];
  return (
    <GallerySectionFrame
      id="filterbar"
      title="FilterBar"
      note="Used inside ListToolbar. Pages keep the values in the URL; this demo keeps local state."
    >
      <State label="Default">
        <FilterBar value={value} onChange={setValue} apps={options} />
      </State>
      <State label="Disabled">
        <FilterBar value={value} onChange={setValue} apps={options} disabled />
      </State>
    </GallerySectionFrame>
  );
}

export function ListToolbarSection() {
  const apps = useApps();
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [label, setLabel] = useState<Label | "all">("winner");
  const [search, setSearch] = useState("");
  const [view, setView] = useState("table");
  const options = apps.data ?? [];
  const clear = (): void => {
    setFilters(DEFAULT_FILTERS);
    setLabel("all");
    setSearch("");
  };
  return (
    <GallerySectionFrame
      id="listtoolbar"
      title="ListToolbar"
      note="Every criterion of a list, on the list's own page. Below 1024px the fields collapse behind one button."
    >
      <State label="Shared filters only">
        <ListToolbar
          ariaLabel="Bộ lọc dùng chung"
          filters={filters}
          onFiltersChange={setFilters}
          apps={options}
          onClear={clear}
        />
      </State>
      <State label="Search, label, active count and view switch">
        <ListToolbar
          ariaLabel="Bộ lọc danh sách"
          filters={filters}
          onFiltersChange={setFilters}
          apps={options}
          search={{ label: "Tìm campaign", placeholder: "Tìm theo tên", value: search, onChange: setSearch }}
          label={{ value: label, onChange: setLabel }}
          trailing={
            <SelectField
              label="Kiểu xem"
              value={view}
              options={[
                { value: "table", label: "Bảng" },
                { value: "grid", label: "Lưới" },
              ]}
              onChange={setView}
            />
          }
          onClear={clear}
        />
      </State>
    </GallerySectionFrame>
  );
}

const PAGE_SIZES = [25, 50, 100] as const;
const TOTAL_ROWS = 128;

export function PaginationBarSection() {
  const [page, setPage] = useState(0);
  const [size, setSize] = useState<number>(PAGE_SIZES[0]);
  const to = Math.min((page + 1) * size, TOTAL_ROWS);
  const paging = {
    from: page * size + 1,
    to,
    hasPrevious: page > 0,
    hasNext: to < TOTAL_ROWS,
    onPrevious: () => {
      setPage(page - 1);
    },
    onNext: () => {
      setPage(page + 1);
    },
  };
  return (
    <GallerySectionFrame id="paginationbar" title="PaginationBar">
      <State label="Range only">
        <PaginationBar busy={false} pagination={paging} />
      </State>
      <State label="Page, total and page size">
        <PaginationBar
          busy={false}
          pagination={{
            ...paging,
            page,
            total: TOTAL_ROWS,
            onFirst: () => {
              setPage(0);
            },
            pageSize: {
              value: size,
              options: PAGE_SIZES,
              onChange: (next) => {
                setSize(next);
                setPage(0);
              },
            },
          }}
        />
      </State>
      <State label="Busy">
        <PaginationBar busy pagination={{ ...paging, page, total: TOTAL_ROWS }} />
      </State>
    </GallerySectionFrame>
  );
}

export function PanelSection() {
  return (
    <GallerySectionFrame id="panel" title="Panel" note="A titled block on the page surface, without a card around it.">
      <State label="With actions">
        <Panel title="Ad Account" headingLevel={4} actions={<Button size="sm">Kết nối</Button>}>
          <p className="text-table text-foreground-muted">Nội dung nằm thẳng trên nền trang.</p>
        </Panel>
      </State>
    </GallerySectionFrame>
  );
}

export function SelectFieldSection() {
  const [value, setValue] = useState("all");
  const options = [
    { value: "all", label: "Mọi nền tảng" },
    { value: "meta", label: "Meta" },
  ];
  return (
    <GallerySectionFrame id="selectfield" title="SelectField">
      <Row>
        <State label="Default">
          <SelectField label="Nền tảng" value={value} options={options} onChange={setValue} />
        </State>
        <State label="Active">
          <SelectField label="Nền tảng đang lọc" value={value} options={options} onChange={setValue} active />
        </State>
        <State label="Disabled">
          <SelectField label="Nền tảng đã khóa" value={value} options={options} onChange={setValue} disabled />
        </State>
      </Row>
    </GallerySectionFrame>
  );
}

export function KpiStripSection() {
  return (
    <GallerySectionFrame id="kpistrip" title="KpiStrip">
      <State label="Ready">
        <KpiStrip items={READY_KPIS} ariaLabel="Chỉ số chính" comparisonLabel="vs kỳ trước" />
      </State>
      <State label="Pending and zero">
        <KpiStrip items={PENDING_KPIS} ariaLabel="Chỉ số khi chưa có Adjust" />
      </State>
      <State label="Loading">
        <KpiStrip items={READY_KPIS} ariaLabel="Chỉ số đang tải" loading />
      </State>
    </GallerySectionFrame>
  );
}

export function ChartPanelSection() {
  const overview = useOverview(DEFAULT_FILTERS);
  const { toast } = useToast();
  const series = overview.data?.daily ?? [];
  return (
    <GallerySectionFrame
      id="chartpanel"
      title="ChartPanel"
      note="Chart content is a placeholder SVG fed by the mock API; screens plug in their own chart."
    >
      <State label="Ready">
        <ChartPanel
          title="Spend & ROAS D7"
          headingLevel={4}
          legend={LEGEND}
          status={series.length > 0 ? "ready" : "loading"}
          actions={
            <Button
              variant="ghost"
              iconOnly
              aria-label="Export chart"
              onClick={() => {
                toast({ message: "Đã xếp hàng export", kind: "info" });
              }}
            >
              <Download aria-hidden="true" className="size-4" />
            </Button>
          }
        >
          <MiniChart series={series} label="Spend and ROAS D7 by day" />
        </ChartPanel>
      </State>
      <State label="Loading">
        <ChartPanel title="Spend theo nền tảng" headingLevel={4} status="loading">
          <div />
        </ChartPanel>
      </State>
      <State label="Empty">
        <ChartPanel title="Cohort ROAS" headingLevel={4} status="empty">
          <div />
        </ChartPanel>
      </State>
      <State label="Error">
        <ChartPanel
          title="Velocity · ROAS D7"
          headingLevel={4}
          status="error"
          onRetry={() => {
            toast({ message: "Đang thử lại", kind: "info" });
          }}
        >
          <div />
        </ChartPanel>
      </State>
    </GallerySectionFrame>
  );
}

const TAB_ITEMS = [
  { value: "all", label: "Tất cả", count: 123 },
  { value: "winner", label: "winner", count: 21 },
  { value: "candidate", label: "candidate", count: 34 },
  { value: "learning", label: "learning", count: 0 },
];

export function TabsSection() {
  const [value, setValue] = useState("all");
  const [other, setOther] = useState("all");
  const { toast } = useToast();
  return (
    <GallerySectionFrame id="tabs" title="Tabs">
      <State label="With counts and toolbar">
        <Tabs
          items={TAB_ITEMS}
          value={value}
          onValueChange={setValue}
          ariaLabel="Label"
          trailing={
            <Button
              variant="secondary"
              onClick={() => {
                toast({ message: "Đã xếp hàng export", kind: "info" });
              }}
            >
              <Download aria-hidden="true" className="size-4" />
              Export
            </Button>
          }
        />
      </State>
      <State label="Disabled tab">
        <Tabs
          items={[...TAB_ITEMS.slice(0, 2), { value: "none", label: "Chưa có Attribute", disabled: true }]}
          value={other}
          onValueChange={setOther}
          ariaLabel="Attribute"
        />
      </State>
    </GallerySectionFrame>
  );
}
