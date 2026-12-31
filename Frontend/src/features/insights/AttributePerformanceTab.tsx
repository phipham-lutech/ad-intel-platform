import { useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { DataTable } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { filterWindow, filtersToSearch, formatRangeCaption } from "../../components/filters";
import { Panel } from "../../components/Panel";
import { useAttributePerformance } from "../attribute-intel/api";
import { valueLabel } from "../attribute-intel/labels";
import { ATTRIBUTE_ORDER, HOOK_ATTRIBUTE, rowsOfAttribute, totalRoas, UNKNOWN_VALUE } from "../attribute-intel/model";

import { AttributePicker } from "./AttributePicker";
import { performanceColumns } from "./performanceColumns";
import {
  arrangeRows,
  bestKnownAttribute,
  defaultSortFor,
  isAllUnknown,
  knownShareOf,
  openingAttribute,
  shareText,
  totalRowOf,
  TOTAL_VALUE,
} from "./performanceModel";
import { SourceStrip } from "./SourceStrip";

import type { DataTableSort } from "../../components/DataTable";
import type { FilterState } from "../../components/filters";
import type { AttributePerformanceRow } from "../attribute-intel/model";

const DEFAULT_COHORT_AGE = "d7";
const NO_ROWS: readonly AttributePerformanceRow[] = [];

interface Choice {
  attribute: string;
  sort: DataTableSort | null;
}

export function AttributePerformanceTab({ filters }: { filters: FilterState }) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("creatives");
  const { t: ta } = useTranslation("attributeIntel");
  const navigate = useNavigate();
  const [choice, setChoice] = useState<Choice | null>(null);

  const platform = filters.platform === "all" ? null : filters.platform;
  const range = filterWindow(filters);
  const performance = useAttributePerformance({
    window: range,
    appId: filters.app === "all" ? null : filters.app,
    os: filters.os === "all" ? null : filters.os,
    platform,
  });
  const data = performance.data;
  const items = data?.items ?? NO_ROWS;
  const attribute = choice?.attribute ?? openingAttribute(items);
  const sort = choice === null ? defaultSortFor(attribute) : choice.sort;
  const scopeRoas = totalRoas(data);
  const cohortAge = (data?.scope.cohort_age ?? DEFAULT_COHORT_AGE).toUpperCase();
  const nameOf = (name: string): string => tc(`attributes.names.${name}`, { defaultValue: name });
  const attributeName = nameOf(attribute);

  const values = useMemo(() => rowsOfAttribute(items, attribute), [items, attribute]);
  const allUnknown = isAllUnknown(values);
  const rows = useMemo(
    () =>
      data === undefined || values.length === 0 || allUnknown
        ? []
        : [totalRowOf(attribute, data.total), ...arrangeRows(attribute, values, sort)],
    [data, values, allUnknown, attribute, sort],
  );
  const columns = useMemo(
    () => performanceColumns({ t, ta, scopeRoas, cohortAge, withHookRate: platform !== null }),
    [t, ta, scopeRoas, cohortAge, platform],
  );

  let status: "ready" | "loading" | "error" = "ready";
  if (performance.isError) status = "error";
  else if (performance.isPending) status = "loading";

  const chooseAttribute = (next: string): void => {
    setChoice({ attribute: next, sort: defaultSortFor(next) });
  };

  const openCreatives = (row?: AttributePerformanceRow): void => {
    void navigate({
      to: "/creatives",
      search: { ...filtersToSearch(filters, null), ...(row ? { attribute, attribute_value: row.value } : {}) },
    });
  };

  const alternative = allUnknown ? bestKnownAttribute(items) : null;
  const noValue = (
    <EmptyState
      title={t("performance.noValue.title", { attribute: attributeName })}
      description={t("performance.noValue.hint")}
      action={
        <span className="flex flex-wrap justify-center gap-2">
          {alternative === null ? null : (
            <Button
              onClick={() => {
                chooseAttribute(alternative.attribute);
              }}
            >
              {t("performance.noValue.alternative", {
                attribute: nameOf(alternative.attribute),
                percent: shareText(alternative.known),
              })}
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={() => {
              openCreatives();
            }}
          >
            {t("performance.noValue.openCreatives")}
          </Button>
        </span>
      }
    />
  );

  const hasScope = status === "loading" || (status === "ready" && items.length > 0);

  return (
    <Panel id="attribute-performance" title={t("performance.title")} bodyClassName="@container">
      <p className="-mt-2 mb-4 text-body text-foreground-muted">{t("performance.question")}</p>
      <div className="flex flex-col gap-5">
        {hasScope ? (
          <SourceStrip
            total={data?.total}
            known={knownShareOf(values)}
            attributeName={attributeName}
            range={formatRangeCaption(range)}
            cohortAge={cohortAge}
          />
        ) : null}
        <div className="grid gap-x-8 gap-y-4 @4xl:grid-cols-[13rem_minmax(0,1fr)]">
          <AttributePicker
            options={ATTRIBUTE_ORDER.map((value) => ({
              value,
              label: nameOf(value),
              known: knownShareOf(rowsOfAttribute(items, value)),
            }))}
            value={attribute}
            onChange={chooseAttribute}
          />
          <div className="min-w-0">
            <p className="flex min-h-[38px] flex-wrap items-center gap-x-2 text-table">
              <span className="font-semibold">{attributeName}</span>
              <span className="text-foreground-muted">
                {t(`performance.meaning.${attribute}`, { defaultValue: "" })}
              </span>
            </p>
            {allUnknown ? (
              noValue
            ) : (
              <DataTable
                caption={t("performance.tableCaption", { attribute: attributeName })}
                columns={columns}
                rows={rows}
                getRowId={(row) => `${row.attribute}:${row.value}`}
                rowLabel={(row) =>
                  t("performance.openRow", { attribute: attributeName, value: valueLabel(ta, attribute, row.value) })
                }
                status={status}
                skeletonRows={6}
                sort={sort}
                onSortChange={(next) => {
                  setChoice({ attribute, sort: next ?? defaultSortFor(attribute) });
                }}
                alwaysSorted
                onRowClick={openCreatives}
                isRowClickable={(row) =>
                  row.value !== UNKNOWN_VALUE && row.value !== TOTAL_VALUE && attribute !== HOOK_ATTRIBUTE
                }
                onRetry={() => {
                  void performance.refetch();
                }}
                emptyState={<EmptyState title={t("performance.empty")} description={t("performance.emptyHint")} />}
              />
            )}
          </div>
        </div>
      </div>
    </Panel>
  );
}
