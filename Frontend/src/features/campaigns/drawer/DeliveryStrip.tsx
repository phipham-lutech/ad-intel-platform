import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Tooltip } from "../../../components/Tooltip";
import { MetricCell } from "../display";

import { integer, percent, perMille, usdCents } from "./figures";

import type { Schemas } from "../../../api/client";
import type { DailyFigures } from "../api";

interface Item {
  key: string;
  metric: Schemas["Metric"];
  format: (value: string) => string;
  reason?: string | undefined;
  tip?: string | undefined;
}

export function DeliveryStrip({ figures }: { figures: DailyFigures }) {
  const { t } = useTranslation("campaigns");
  const installReason = t("drawer.delivery.pendingInstalls");
  const items: Item[] = [
    { key: "installs", metric: figures.installs, format: integer, reason: installReason },
    { key: "cpi", metric: figures.cpi, format: usdCents, reason: installReason },
    { key: "ipm", metric: figures.ipm, format: perMille, reason: installReason },
    { key: "ctr", metric: figures.ctr, format: (value) => percent(value) },
    { key: "cpm", metric: figures.cpm, format: usdCents },
    {
      key: "platformInstalls",
      metric: figures.platform_installs,
      format: integer,
      tip: t("drawer.delivery.platformInstallsTip"),
    },
  ];
  return (
    <dl
      aria-label={t("drawer.delivery.group")}
      className="grid grid-cols-3 gap-y-3 rounded-panel border border-border bg-surface px-4 py-2.5 @2xl:grid-cols-6"
    >
      {items.map((item) => (
        <div key={item.key} data-testid={`delivery-${item.key}`} className="min-w-0">
          <dt className="flex items-center gap-1 text-caption text-foreground-muted">
            {t(`drawer.delivery.${item.key}`)}
            {item.tip ? (
              <Tooltip content={item.tip}>
                <span tabIndex={0} role="img" aria-label={item.tip} className="text-foreground-subtle">
                  <Info aria-hidden="true" className="size-3" />
                </span>
              </Tooltip>
            ) : null}
          </dt>
          <dd className="num !text-left text-body">
            <MetricCell metric={item.metric} format={item.format} reason={item.reason} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
