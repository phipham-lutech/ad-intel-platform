import { formatLiftProse, insightSubject } from "./model";

import type { Insight } from "./model";
import type { TFunction } from "i18next";

export const attributeLabel = (t: TFunction<"insights">, attribute: string): string =>
  t(`attribute.${attribute}`, { defaultValue: attribute });

export const platformLabel = (t: TFunction<"components">, platform: string): string =>
  t(`filters.${platform}`, { defaultValue: platform });

export const osLabel = (t: TFunction<"components">, os: string): string => t(`filters.${os}`, { defaultValue: os });

export interface InsightScopeLike {
  app_id: string | null;
  os: string | null;
  platform: string | null;
}

export const scopeLabel = (
  t: TFunction<"insights">,
  tc: TFunction<"components">,
  scope: InsightScopeLike,
  appNames: ReadonlyMap<string, string>,
): string[] => [
  scope.app_id === null ? t("queue.scope.all") : (appNames.get(scope.app_id) ?? t("lift.unknownApp")),
  scope.os === null ? t("queue.scope.anyOs") : osLabel(tc, scope.os),
  scope.platform === null ? t("queue.scope.anyPlatform") : platformLabel(tc, scope.platform),
];

export const statementText = (t: TFunction<"insights">, insight: Insight): string => {
  const text = insight.ai_text_vi?.trim() ?? "";
  if (text !== "") return text;
  const subject = insightSubject(insight);
  const templated =
    subject === null
      ? ""
      : t(`statement.${insight.statement_code}`, {
          defaultValue: "",
          attribute: attributeLabel(t, subject.attribute),
          value: subject.value,
          lift: formatLiftProse(subject.lift),
        });
  return templated === "" ? t("statement.unknown", { code: insight.statement_code }) : templated;
};
