import { Gauge } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { ChartPanel } from "../../../components/ChartPanel";
import { SeriesChart } from "../charts/SeriesChart";
import { shortDate } from "../drawer/figures";

import { formatPoints, VelocityReadingView } from "./VelocityReadout";
import { readVelocity } from "./velocityVerdict";

import type { Schemas } from "../../../api/client";

const toNumber = (value: string | null): number | null => (value === null ? null : Number(value));

export interface ReadingControl {
  id: string;
  open: boolean;
  onToggle: () => void;
}

interface VelocityPanelProps {
  velocity: readonly Schemas["VelocityPoint"][];
  readingControl?: ReadingControl | undefined;
}

export function VelocityPanel({ velocity, readingControl }: VelocityPanelProps) {
  const { t } = useTranslation("campaigns");
  const { t: tc } = useTranslation("components");
  const ownId = useId();
  const [ownOpen, setOwnOpen] = useState(false);
  const readingId = readingControl?.id ?? ownId;
  const open = readingControl?.open ?? ownOpen;
  const toggle =
    readingControl?.onToggle ??
    (() => {
      setOwnOpen((current) => !current);
    });
  const roas = velocity.filter((point) => point.metric === "roas_d7");
  const hasData = roas.some((point) => point.velocity !== null);
  const reading = useMemo(() => readVelocity(velocity), [velocity]);
  return (
    <ChartPanel
      title={t("detail.velocityTitle")}
      status={hasData ? "ready" : "empty"}
      height={200}
      legend={[
        { label: t("detail.velocity"), color: "var(--chart-series-2)", negativeColor: "var(--chart-negative)" },
        { label: t("detail.acceleration"), color: "var(--chart-series-3)", shape: "line" },
      ]}
      actions={
        hasData ? (
          <Button
            variant={open ? "secondary" : "primary"}
            aria-expanded={open}
            aria-controls={open ? readingId : undefined}
            onClick={toggle}
            className="-my-1 h-7 px-2.5 text-label"
          >
            <Gauge aria-hidden="true" className="size-3.5" />
            {open ? t("detail.velocityHide") : t("detail.velocityRead")}
          </Button>
        ) : undefined
      }
    >
      <SeriesChart
        height={200}
        ariaLabel={t("detail.velocityAria")}
        tableHeader={t("detail.day")}
        pendingText={tc("pending.label")}
        categories={roas.map((point) => shortDate(point.date))}
        panes={[{ format: formatPoints }]}
        series={[
          {
            key: "velocity",
            label: t("detail.velocity"),
            type: "bar",
            color: "var(--chart-series-2)",
            negativeColor: "var(--chart-negative)",
            values: roas.map((point) => toNumber(point.velocity)),
            format: formatPoints,
          },
          {
            key: "acceleration",
            label: t("detail.acceleration"),
            type: "line",
            color: "var(--chart-series-3)",
            values: roas.map((point) => toNumber(point.acceleration)),
            format: formatPoints,
          },
        ]}
      />
      <p className="mt-2 text-caption text-foreground-muted">{t("detail.velocityHow")}</p>
      {open && readingControl === undefined ? (
        <VelocityReadingView id={readingId} reading={reading} className="mt-3 border-t border-border pt-3" />
      ) : null}
    </ChartPanel>
  );
}
