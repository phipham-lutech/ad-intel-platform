import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ChartPanel } from "../../components/ChartPanel";
import { DataTable } from "../../components/DataTable";
import { Drawer } from "../../components/Drawer";
import { EmptyState } from "../../components/EmptyState";
import { formatInteger } from "../../components/format";
import { SelectField } from "../../components/SelectField";
import { SeriesChart } from "../campaigns/charts/SeriesChart";

import { busiestDay, countedDays, KEY_RANGES, useKeyRequestDays } from "./key-usage";
import { keyReason, KeyStatus } from "./KeyStatus";
import { formatSlotDate } from "./model";

import type { DataTableColumn } from "../../components/DataTable";
import type { CountedDay, KeyRange, KeyUsage } from "./key-usage";

const CHART_HEIGHT = 240;

const fullDate = (date: string): string => date.split("-").reverse().join("/");

interface KeyUsageDrawerProps {
  item: KeyUsage;
  name: string;
  now: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function KeyUsageDrawer({ item, name, now, open, onOpenChange }: KeyUsageDrawerProps) {
  const { t } = useTranslation("data-health");
  const [range, setRange] = useState<KeyRange>(30);
  const query = useKeyRequestDays(open ? item.id : null, range);
  const days = query.data?.days ?? [];
  const counted = countedDays(days);
  const busiest = busiestDay(counted);
  const countedFrom = query.data?.counted_from ?? item.counted_from;
  const reason = keyReason(t, item);

  let status: "ready" | "loading" | "error" = "ready";
  if (query.data === undefined) status = query.isError ? "error" : "loading";

  const columns: DataTableColumn<CountedDay>[] = [
    {
      id: "date",
      header: t("keys.history.date"),
      cell: (day) => <span className="num whitespace-nowrap">{fullDate(day.date)}</span>,
    },
    {
      id: "requests",
      header: t("keys.history.requests"),
      align: "right",
      cell: (day) => <span className="num">{formatInteger(day.requests)}</span>,
    },
  ];
  const facts = [
    { label: t("keys.history.total"), value: formatInteger(counted.reduce((sum, day) => sum + day.requests, 0)) },
    {
      label: t("keys.history.busiest"),
      value:
        busiest === null
          ? "—"
          : t("keys.history.busiestValue", {
              requests: formatInteger(busiest.requests),
              date: formatSlotDate(busiest.date),
            }),
    },
    ...(countedFrom === null ? [] : [{ label: t("keys.history.countedFrom"), value: fullDate(countedFrom) }]),
  ];

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={name}
      focusContentOnOpen
      subheader={
        <div className="flex flex-wrap items-start gap-x-4 gap-y-1 text-table">
          <span className="text-foreground-muted">
            {t(`providers.${item.provider}`, { ns: "settingsConnections" })} · {t(`keys.type.${item.type}`)}
          </span>
          <KeyStatus item={item} now={now} />
        </div>
      }
      bodyClassName="flex flex-col gap-6"
    >
      {reason !== null && item.type === "platform" ? (
        <p className="rounded-control bg-surface-muted px-3 py-2.5 text-table wrap-anywhere">{reason}</p>
      ) : null}
      <ChartPanel
        title={t("keys.history.title")}
        headingLevel={3}
        status={status}
        onRetry={() => void query.refetch()}
        height={CHART_HEIGHT}
        actions={
          <SelectField
            label={t("keys.history.range")}
            value={String(range)}
            options={KEY_RANGES.map((value) => ({
              value: String(value),
              label: t("keys.history.rangeDays", { count: value }),
            }))}
            onChange={(next) => {
              setRange(KEY_RANGES.find((value) => String(value) === next) ?? range);
            }}
          />
        }
      >
        {counted.length === 0 ? (
          <EmptyState title={t("keys.history.emptyTitle")} description={t("keys.history.emptyDescription")} />
        ) : (
          <div className="flex flex-col gap-4">
            <dl className="flex flex-wrap gap-x-5 gap-y-2 text-table">
              {facts.map((fact) => (
                <div key={fact.label} className="flex items-baseline gap-2">
                  <dt className="text-foreground-muted">{fact.label}</dt>
                  <dd className="font-semibold tabular-nums">{fact.value}</dd>
                </div>
              ))}
            </dl>
            <SeriesChart
              height={CHART_HEIGHT}
              ariaLabel={t("keys.history.chart", { name })}
              tableHeader={t("keys.history.date")}
              pendingText={t("keys.notCounted")}
              categories={days.map((day) => formatSlotDate(day.date))}
              panes={[{ format: formatInteger }]}
              series={[
                {
                  key: "requests",
                  label: t("keys.history.requests"),
                  type: "bar",
                  color: "var(--chart-series-1)",
                  values: days.map((day) => day.requests),
                  format: formatInteger,
                },
              ]}
            />
          </div>
        )}
      </ChartPanel>
      {counted.length === 0 ? null : (
        <DataTable
          caption={t("keys.history.caption", { name })}
          columns={columns}
          rows={[...counted].reverse()}
          getRowId={(day) => day.date}
        />
      )}
    </Drawer>
  );
}
