import { useTranslation } from "react-i18next";

import { cn } from "../components/cn";
import { formatClock } from "../components/format";
import { Tooltip } from "../components/Tooltip";

import { useOverview } from "./api";

import type { FilterState } from "../components/filters";

export function SidebarStatus({ filters, collapsed }: { filters: FilterState; collapsed: boolean }) {
  const { t } = useTranslation("common");
  const overview = useOverview(filters);
  const time = overview.dataUpdatedAt > 0 ? formatClock(new Date(overview.dataUpdatedAt).toISOString()) : null;
  if (time === null) return null;
  const text = t("app.lastUpdated", { time });
  return (
    <Tooltip
      content={collapsed ? `${text}\n${t("app.lastUpdatedTip")}` : t("app.lastUpdatedTip")}
      side={collapsed ? "right" : "top"}
    >
      <span
        tabIndex={0}
        className={cn(
          "flex items-center gap-2 rounded-badge px-2.5 py-1 text-label font-normal text-foreground-muted",
          collapsed && "justify-center px-0",
        )}
      >
        <span aria-hidden="true" className="size-[9px] shrink-0 rounded-[2px] bg-mint" />
        <span className={cn("tabular-nums", collapsed && "sr-only")}>{text}</span>
      </span>
    </Tooltip>
  );
}
