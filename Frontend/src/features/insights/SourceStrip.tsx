import { useTranslation } from "react-i18next";

import { formatInteger, formatUsd } from "../../components/format";
import { InfoTip } from "../../components/InfoTip";
import { Skeleton } from "../../components/Skeleton";
import { metricNumber } from "../attribute-intel/model";

import { MOSTLY_KNOWN_FROM, shareText } from "./performanceModel";

import type { AttributeFigures } from "../attribute-intel/model";

interface SourceStripProps {
  total: AttributeFigures | undefined;
  known: number | null;
  attributeName: string;
  range: string;
  cohortAge: string;
}

interface SourceItem {
  key: string;
  label: string;
  value: string;
  note: string;
  tip: string;
}

export function SourceStrip({ total, known, attributeName, range, cohortAge }: SourceStripProps) {
  const { t } = useTranslation("insights");
  const cohort = metricNumber(total?.roas_coverage);
  const hasCohort = cohort !== null && cohort > 0;

  let knownNote = t("performance.source.valueNote");
  if (known === 0) knownNote = t("performance.source.valueNone");
  else if (known === 1) knownNote = t("performance.source.valueAll");
  else if (known !== null && known < MOSTLY_KNOWN_FROM) knownNote = t("performance.source.valueLow");

  const items: SourceItem[] = [
    {
      key: "delivery",
      label: t("performance.source.delivery"),
      value: total === undefined ? "" : formatUsd(total.spend_usd),
      note: t("performance.source.deliveryNote", { creatives: formatInteger(total?.creatives ?? 0), range }),
      tip: t("performance.source.deliveryTip"),
    },
    {
      key: "value",
      label: t("performance.source.value", { attribute: attributeName }),
      value: t("performance.source.ofSpend", { percent: shareText(known) }),
      note: knownNote,
      tip: t("performance.source.valueTip"),
    },
    {
      key: "cohort",
      label: t("performance.source.cohort"),
      value: t("performance.source.ofSpend", { percent: shareText(cohort) }),
      note: hasCohort ? t("performance.source.cohortNote") : t("performance.source.cohortNone"),
      tip: t("performance.source.cohortTip", { age: cohortAge }),
    },
  ];

  return (
    <section aria-label={t("performance.source.title")} className="rounded-panel bg-wash px-4 py-3.5">
      <dl className="grid gap-y-4 @2xl:grid-cols-3 @2xl:divide-x @2xl:divide-border">
        {items.map((item) => (
          <div key={item.key} className="flex min-w-0 flex-col gap-0.5 @2xl:px-5 @2xl:first:pl-0 @2xl:last:pr-0">
            <dt className="flex items-center gap-1 text-label text-foreground-muted">
              {item.label}
              <InfoTip label={t("performance.source.more", { label: item.label })} content={item.tip} />
            </dt>
            {total === undefined ? (
              <dd aria-busy="true" className="flex flex-col gap-1.5 py-1">
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-3.5 w-40" />
              </dd>
            ) : (
              <>
                <dd className="text-section tabular-nums">{item.value}</dd>
                <dd className="text-label font-normal text-foreground-muted">{item.note}</dd>
              </>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}
