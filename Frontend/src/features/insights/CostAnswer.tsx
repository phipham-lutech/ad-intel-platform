import { useTranslation } from "react-i18next";

import { formatInteger, formatPercent, formatUsd } from "../../components/format";
import { InfoTip } from "../../components/InfoTip";
import { PendingValue } from "../../components/PendingValue";
import { valueLabel } from "../attribute-intel/labels";
import { metricNumber } from "../attribute-intel/model";

import { answerOf, cheaperKinds, gapOf, pricierKinds } from "./costModel";

import type { CreativeCost, CreativeCostGroup } from "../attribute-intel/model";
import type { ReactNode } from "react";

interface CostAnswerProps {
  data: CreativeCost;
  platformName: string;
  range: string;
}

interface Fact {
  key: string;
  label: string;
  value: ReactNode;
  note: string;
  tip: string;
}

export function CostAnswer({ data, platformName, range }: CostAnswerProps) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("creatives");
  const { t: ta } = useTranslation("attributeIntel");
  const answer = answerOf(data);
  const minSpend = formatUsd(data.min_spend);
  const noInstall = t("kinds.noInstallReason", { platform: platformName });

  const kindName = (group: CreativeCostGroup): string =>
    t("kinds.answer.kind", {
      value: valueLabel(ta, group.attribute, group.value),
      attribute: tc(`attributes.names.${group.attribute}`, { defaultValue: group.attribute }),
    });
  const pricier = pricierKinds(data);

  const facts: Fact[] = [
    {
      key: "cpi",
      label: t("kinds.fact.cpi"),
      value: (
        <PendingValue
          value={metricNumber(data.total.platform_cpi)}
          format={(value) => formatUsd(value, 2)}
          reason={noInstall}
        />
      ),
      note: t("kinds.fact.cpiNote"),
      tip: t("kinds.fact.cpiTip", { platform: platformName }),
    },
    {
      key: "installs",
      label: t("kinds.fact.installs", { platform: platformName }),
      value: (
        <PendingValue value={metricNumber(data.total.platform_installs)} format={formatInteger} reason={noInstall} />
      ),
      note: t("kinds.fact.installsNote", { spend: formatUsd(data.total.spend_usd), range }),
      tip: t("kinds.fact.installsTip", { platform: platformName }),
    },
    {
      key: "compared",
      label: t("kinds.fact.compared"),
      value: t("kinds.fact.comparedValue", {
        compared: formatInteger(data.total.compared),
        creatives: formatInteger(data.total.creatives),
      }),
      note: t("kinds.fact.comparedNote", { minSpend }),
      tip: t("kinds.fact.comparedTip", { minSpend }),
    },
  ];

  return (
    <section aria-label={t("kinds.answer.title")} className="flex flex-col gap-4 rounded-panel bg-wash px-4 py-4">
      <div className="flex flex-col gap-1.5">
        {answer === "make_more" ? (
          <>
            <p className="text-label text-foreground-muted">{t("kinds.answer.makeMore")}</p>
            <ul className="flex flex-col gap-1">
              {cheaperKinds(data).map((group) => (
                <li
                  key={`${group.attribute}:${group.value}`}
                  className="flex flex-wrap items-baseline gap-x-2 text-section"
                >
                  {kindName(group)}
                  <span className="text-table font-semibold text-success">
                    {t("kinds.verdict.cheaper", { percent: formatPercent(-(gapOf(group.ratio) ?? 0), 0) })}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p className="text-section">
              {t(`kinds.answer.${answer}`, { platform: platformName, minSpend, minCreatives: data.min_creatives })}
            </p>
            {data.creatives.length > 0 ? <p className="text-table">{t("kinds.answer.seeCheapest")}</p> : null}
          </>
        )}
        {pricier.length === 0 ? null : (
          <p className="text-table">{t("kinds.answer.pricier", { kinds: pricier.map(kindName).join(", ") })}</p>
        )}
        <p className="max-w-[80ch] text-label font-normal text-foreground-muted">
          {t("kinds.answer.caveat", { platform: platformName })}
        </p>
      </div>
      <dl className="grid gap-y-4 border-t border-border pt-4 @2xl:grid-cols-3 @2xl:divide-x @2xl:divide-border">
        {facts.map((fact) => (
          <div key={fact.key} className="flex min-w-0 flex-col gap-0.5 @2xl:px-5 @2xl:first:pl-0 @2xl:last:pr-0">
            <dt className="flex items-center gap-1 text-label text-foreground-muted">
              {fact.label}
              <InfoTip label={t("kinds.fact.more", { label: fact.label })} content={fact.tip} />
            </dt>
            <dd className="text-section tabular-nums">{fact.value}</dd>
            <dd className="text-label font-normal text-foreground-muted">{fact.note}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
