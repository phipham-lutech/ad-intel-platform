import { Clock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { formatClock } from "../components/format";
import { Tooltip } from "../components/Tooltip";

import { useOverview } from "./api";

import type { FilterState } from "../components/filters";

export function HeaderStatus({ filters }: { filters: FilterState }) {
  const { t } = useTranslation("common");
  const overview = useOverview(filters);
  const time = overview.dataUpdatedAt > 0 ? formatClock(new Date(overview.dataUpdatedAt).toISOString()) : null;
  if (time === null) return null;
  return (
    <Tooltip content={t("app.lastUpdatedTip")}>
      <span
        tabIndex={0}
        className="num hidden items-center gap-1.5 text-label font-normal text-foreground-muted sm:inline-flex"
      >
        <Clock aria-hidden="true" className="size-3.5" />
        {t("app.lastUpdated", { time })}
      </span>
    </Tooltip>
  );
}
