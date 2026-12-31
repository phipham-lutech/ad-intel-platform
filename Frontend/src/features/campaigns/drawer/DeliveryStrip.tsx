import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Tooltip } from "../../../components/Tooltip";
import { MetricCell } from "../display";

import { integer, percent, perMille, usdCents } from "./figures";
import { usePlatformInstallsText } from "./platformInstalls";

import type { Schemas } from "../../../api/client";
import type { DailyFigures } from "../api";

interface Item {
  key: string;
  label?: string | undefined;
  metric: Schemas["Metric"];
  format: (value: string) => string;
  reason?: string | undefined;
  tip?: string | undefined;
}

interface DeliveryStripProps {
  figures: DailyFigures;
  platform: string | undefined;
}

export function DeliveryStrip({ figures, platform }: DeliveryStripProps) {
  const { t } = useTranslation("campaigns");
  const platformInstalls = usePlatformInstallsText(platform);
  const installReason = t("drawer.delivery.pendingInstalls");
  const items: Item[] = [
    { key: "installs", metric: figures.installs, format: integer, reason: installReason },
    { key: "cpi", metric: figures.cpi, format: usdCents, reason: installReason },
    { key: "ipm", metric: figures.ipm, format: perMille, reason: installReason },
    { key: "ctr", metric: figures.ctr, format: (value) => percent(value) },
    { key: "cpm", metric: figures.cpm, format: usdCents },
    {
      key: "platformInstalls",
      label: platformInstalls.label,
      metric: figures.platform_installs,
      format: integer,
      reason: platformInstalls.reason,
      tip: platformInstalls.tip,
    },
  ];
  return (
    <dl aria-label={t("drawer.delivery.group")} className="grid grid-cols-2 gap-3 @md:grid-cols-3 @3xl:grid-cols-6">
      {items.map((item) => (
        <div
          key={item.key}
          data-testid={`delivery-${item.key}`}
          className="min-w-0 rounded-panel border border-border bg-wash px-4 py-3"
        >
          <dt className="flex items-center gap-1 text-table text-foreground-muted">
            {item.label ?? t(`drawer.delivery.${item.key}`)}
            {item.tip ? (
              <Tooltip content={item.tip}>
                <span tabIndex={0} role="img" aria-label={item.tip} className="text-foreground-subtle">
                  <Info aria-hidden="true" className="size-3" />
                </span>
              </Tooltip>
            ) : null}
          </dt>
          <dd className="num mt-0.5 !text-left text-section">
            <MetricCell metric={item.metric} format={item.format} reason={item.reason} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
