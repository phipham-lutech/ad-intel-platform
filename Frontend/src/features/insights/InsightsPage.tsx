import { useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { parseFilters } from "../../components/filters";
import { PageHeader } from "../../components/PageHeader";

import { InsightQueue } from "./InsightQueue";
import { LiftPanel } from "./LiftPanel";

export function InsightsPage() {
  const { t } = useTranslation("insights");
  const search: Record<string, unknown> = useSearch({ strict: false });
  const filters = parseFilters(search);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("page.title")} />
      <InsightQueue filters={filters} />
      <LiftPanel filters={filters} />
    </div>
  );
}
