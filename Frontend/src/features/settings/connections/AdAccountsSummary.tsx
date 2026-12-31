import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { formatInteger } from "../../../components/format";
import { InfoTip } from "../../../components/InfoTip";
import { Skeleton } from "../../../components/Skeleton";

import { useAdAccountSummary } from "./api";

const FIGURES = ["total", "active", "inactive", "unknown", "tracked"] as const;

export function AdAccountsSummary() {
  const { t } = useTranslation("settingsConnections");
  const { t: tc } = useTranslation("common");
  const { data, isError, isFetching, refetch } = useAdAccountSummary();

  if (data === undefined && isError) {
    return (
      <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-panel bg-wash px-4 py-3">
        <p className="text-table text-foreground-muted">{t("adAccounts.summary.failed")}</p>
        <Button variant="secondary" loading={isFetching} onClick={() => void refetch()}>
          {tc("state.retry")}
        </Button>
      </div>
    );
  }
  if (data?.total === 0) return null;

  // Active and inactive only add up to the total once no account is left unchecked.
  const figures = FIGURES.filter((key) => key !== "unknown" || (data !== undefined && data.unknown > 0));
  return (
    <section
      aria-label={t("adAccounts.summary.title")}
      aria-busy={data === undefined}
      className="@container mb-4 rounded-panel bg-wash px-4 py-3.5"
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 @min-[43rem]:auto-cols-auto @min-[43rem]:grid-flow-col @min-[43rem]:grid-cols-none @min-[43rem]:gap-x-0 @min-[43rem]:divide-x @min-[43rem]:divide-border">
        {figures.map((key) => (
          <div
            key={key}
            className={cn(
              "flex min-w-0 flex-col gap-0.5 @min-[43rem]:px-3 @min-[43rem]:first:pl-0 @min-[43rem]:last:pr-0",
              figures.length % 2 === 1 && "first:col-span-2 @min-[43rem]:first:col-span-1",
            )}
          >
            <dt className="flex items-center gap-1 text-label whitespace-nowrap text-foreground-muted">
              {t(`adAccounts.summary.${key}`)}
              <InfoTip
                label={t("adAccounts.summary.more", { label: t(`adAccounts.summary.${key}`) })}
                content={t(`adAccounts.summary.${key}Tip`)}
              />
            </dt>
            <dd className="text-section tabular-nums">
              {data === undefined ? <Skeleton className="my-1 h-4 w-12" /> : formatInteger(data[key])}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
