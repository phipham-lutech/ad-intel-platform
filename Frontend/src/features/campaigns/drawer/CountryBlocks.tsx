import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { EmptyState } from "../../../components/EmptyState";
import { ErrorState } from "../../../components/ErrorState";
import { Panel } from "../../../components/Panel";
import { Skeleton } from "../../../components/Skeleton";
import { MetricCell } from "../display";

import { CountryLabel } from "./CountryLabel";
import { CountryTable } from "./DataTables";
import { RoasValue } from "./figureColumns";
import { integer, usd } from "./figures";
import { sharesOf } from "./shares";

import type { ApiError } from "../../../app/api";
import type { CountryReport } from "../api";
import type { UseQueryResult } from "@tanstack/react-query";

const TOP_COUNT = 5;

type CountryQuery = UseQueryResult<CountryReport, ApiError>;

function CountryState({ query, rows }: { query: CountryQuery; rows: number }) {
  const { t } = useTranslation("campaigns");
  if (query.isError) {
    return (
      <ErrorState
        title={t("drawer.country.error")}
        className="py-8"
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-2 p-4">
      <span className="sr-only">{t("drawer.country.loading")}</span>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-6 w-full" />
      ))}
    </div>
  );
}

function CountryEmpty() {
  const { t } = useTranslation("campaigns");
  return (
    <EmptyState title={t("drawer.country.emptyTitle")} description={t("drawer.country.emptyHint")} className="py-8" />
  );
}

function TopTable({ report }: { report: CountryReport }) {
  const { t } = useTranslation("campaigns");
  const reason = t("drawer.kpi.pendingRevenue");
  const shares = sharesOf(report.rows.map((row) => Number(row.spend))) ?? [];
  const top = report.rows.slice(0, TOP_COUNT);
  const head = "h-8 border-b border-border px-3 text-label font-normal whitespace-nowrap text-foreground-muted";
  const cell = "h-10 border-b border-border px-3 text-table whitespace-nowrap";
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0">
        <caption className="sr-only">{t("drawer.country.topCaption", { count: top.length })}</caption>
        <thead>
          <tr>
            <th scope="col" className={`${head} text-left`}>
              {t("drawer.country.country")}
            </th>
            <th scope="col" className={`${head} text-right`}>
              {t("drawer.table.spend")}
            </th>
            <th scope="col" className={`${head} w-[22%] min-w-24 text-left`}>
              {t("drawer.country.share")}
            </th>
            <th scope="col" className={`${head} text-right`}>
              {t("drawer.kpi.roasD0")}
            </th>
            <th scope="col" className={`${head} text-right`}>
              {t("drawer.kpi.roasDn")}
            </th>
            <th scope="col" className={`${head} text-right`}>
              {t("drawer.table.installs")}
            </th>
          </tr>
        </thead>
        <tbody>
          {top.map((row, index) => {
            const share = shares[index] ?? 0;
            const shareText = `${share.toFixed(1)}%`;
            return (
              <tr key={row.country_code}>
                <th scope="row" className={`${cell} text-left font-medium`}>
                  <CountryLabel code={row.country_code} />
                </th>
                <td className={`${cell} num`}>{usd(row.spend)}</td>
                <td className={cell}>
                  <span className="flex items-center gap-2">
                    <span aria-hidden="true" className="h-1.5 flex-1 rounded-full bg-surface-muted">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${String(share)}%`, background: "var(--chart-series-2)" }}
                      />
                    </span>
                    <span className="num w-11 text-caption font-normal text-foreground-muted">{shareText}</span>
                  </span>
                </td>
                <td className={`${cell} num`}>
                  <RoasValue metric={row.roas_d0.counted} reason={reason} />
                </td>
                <td className={`${cell} num`}>
                  <RoasValue metric={row.roas_dn.counted} reason={reason} />
                </td>
                <td className={`${cell} num`}>
                  <MetricCell metric={row.installs} format={integer} reason={t("drawer.delivery.pendingInstalls")} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function CountryTopPanel({ query, onShowAll }: { query: CountryQuery; onShowAll: () => void }) {
  const { t } = useTranslation("campaigns");
  const report = query.data;
  let body = <CountryState query={query} rows={TOP_COUNT} />;
  if (report !== undefined) body = report.rows.length === 0 ? <CountryEmpty /> : <TopTable report={report} />;
  const more = report !== undefined && report.rows.length > TOP_COUNT;
  return (
    <Panel
      title={t("drawer.country.title")}
      headingLevel={3}
      bodyClassName="p-0"
      actions={
        more ? (
          <Button variant="ghost" onClick={onShowAll} className="-my-1 h-7 px-2 text-label">
            {t("drawer.country.showAll", { count: report.rows.length })}
          </Button>
        ) : undefined
      }
    >
      {body}
    </Panel>
  );
}

export function CountryTablePanel({ query, id }: { query: CountryQuery; id?: string | undefined }) {
  const { t } = useTranslation("campaigns");
  const report = query.data;
  let body = <CountryState query={query} rows={6} />;
  if (report !== undefined) body = report.rows.length === 0 ? <CountryEmpty /> : <CountryTable report={report} />;
  return (
    <Panel id={id} title={t("drawer.country.title")} headingLevel={3} bodyClassName="p-0" className="scroll-mt-16">
      {body}
    </Panel>
  );
}
