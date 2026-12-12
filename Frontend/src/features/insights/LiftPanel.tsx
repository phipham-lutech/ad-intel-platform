import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useApps } from "../../app/api";
import { Panel } from "../../components/Panel";
import { SelectField } from "../../components/SelectField";

import { useLift } from "./api";
import { BasisSwitch } from "./BasisSwitch";
import { attributeLabel } from "./labels";
import { LiftTable } from "./LiftTable";
import { DEFAULT_LIFT_SORT, LIFT_ATTRIBUTES, paginate, sortLiftRows, toLiftSortKey } from "./model";

import type { DataTableSort } from "../../components/DataTable";
import type { FilterState } from "../../components/filters";
import type { LiftBasis, LiftSort } from "./model";

const ALL_ATTRIBUTES = "all";

const toTableSort = (sort: LiftSort): DataTableSort => ({ columnId: sort.key, direction: sort.direction });

export function LiftPanel({ filters }: { filters: FilterState }) {
  const { t } = useTranslation("insights");
  const [basis, setBasis] = useState<LiftBasis>("mmp");
  const [attribute, setAttribute] = useState(ALL_ATTRIBUTES);
  const [sort, setSort] = useState<LiftSort>(DEFAULT_LIFT_SORT);
  const [page, setPage] = useState(0);

  const lift = useLift(filters, { basis, ...(attribute === ALL_ATTRIBUTES ? {} : { attribute }) });
  const apps = useApps();
  const appNames = useMemo(() => new Map((apps.data ?? []).map((app) => [app.id, app.name])), [apps.data]);
  const sorted = useMemo(() => sortLiftRows(lift.data ?? [], sort), [lift.data, sort]);
  const slice = paginate(sorted, page);

  const attributeOptions = [
    { value: ALL_ATTRIBUTES, label: t("lift.allAttributes") },
    ...LIFT_ATTRIBUTES.map((value) => ({ value, label: attributeLabel(t, value) })),
  ];

  let status: "ready" | "loading" | "error" = "ready";
  if (lift.isError) status = "error";
  else if (lift.isPending) status = "loading";

  const onSortChange = (next: DataTableSort | null): void => {
    const key = next === null ? null : toLiftSortKey(next.columnId);
    if (next !== null && key !== null) setSort({ key, direction: next.direction });
    else setSort(sort.key === DEFAULT_LIFT_SORT.key ? { ...DEFAULT_LIFT_SORT, direction: "asc" } : DEFAULT_LIFT_SORT);
    setPage(0);
  };

  return (
    <Panel
      id="lift"
      title={t("lift.title")}
      bodyClassName="p-0"
      actions={
        <>
          <SelectField
            label={t("lift.attributeFilter")}
            value={attribute}
            options={attributeOptions}
            onChange={(value) => {
              setAttribute(value);
              setPage(0);
            }}
          />
          <BasisSwitch
            value={basis}
            onChange={(next) => {
              setBasis(next);
              setPage(0);
            }}
          />
        </>
      }
    >
      <div className="flex flex-col gap-1 border-b border-border px-4 py-2.5 text-label font-normal text-foreground-muted">
        <p>{t("lift.description")}</p>
        {basis === "platform_only" ? <p className="text-warning">{t("lift.basis.platformOnlyNote")}</p> : null}
      </div>
      <LiftTable
        rows={slice.items}
        scaleRows={sorted}
        status={status}
        appNames={appNames}
        sort={toTableSort(sort)}
        onSortChange={onSortChange}
        pagination={
          slice.total > slice.items.length || slice.hasPrevious
            ? {
                from: slice.from,
                to: slice.to,
                total: slice.total,
                hasPrevious: slice.hasPrevious,
                hasNext: slice.hasNext,
                onPrevious: () => {
                  setPage(page - 1);
                },
                onNext: () => {
                  setPage(page + 1);
                },
              }
            : undefined
        }
        onRetry={() => void lift.refetch()}
      />
      <p className="border-t border-border px-4 py-2.5 text-caption text-foreground-muted">{t("lift.ciLegend")}</p>
    </Panel>
  );
}
