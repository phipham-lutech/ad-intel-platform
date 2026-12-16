import { Copy } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { formatRangeCaption } from "../../../components/filters";
import { LabelBadge } from "../../../components/LabelBadge";
import { Skeleton } from "../../../components/Skeleton";
import { useToast } from "../../../components/Toast";
import { Tooltip } from "../../../components/Tooltip";
import { PlatformTag, useOsName } from "../display";

import { formatSyncStamp } from "./figures";

import type { Schemas } from "../../../api/client";
import type { DateWindow } from "../../../components/filters";
import type { DailyReport } from "../api";

interface DrawerSubheaderProps {
  campaign: Schemas["CampaignDetail"] | undefined;
  campaignError: boolean;
  daily: DailyReport | undefined;
  dailyError: boolean;
  range: DateWindow;
}

function Meta({ campaign }: { campaign: Schemas["CampaignDetail"] }) {
  const { t, i18n } = useTranslation("campaigns");
  const { toast } = useToast();
  const osName = useOsName();
  const statusKey = `campaigns:drawer.status.${campaign.status}`;
  const status = i18n.exists(statusKey) ? t(`drawer.status.${campaign.status}`) : campaign.status;

  const copy = (): void => {
    void navigator.clipboard.writeText(campaign.external_id).then(
      () => {
        toast({ message: t("drawer.copied"), kind: "success" });
      },
      () => {
        toast({ message: t("drawer.copyFailed"), kind: "error" });
      },
    );
  };

  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label font-normal text-foreground-muted">
      {campaign.label === null ? null : (
        <li>
          <LabelBadge label={campaign.label} platformOnly={campaign.platform_only} />
        </li>
      )}
      <li>
        <PlatformTag platform={campaign.platform} />
      </li>
      <li className="max-w-60 truncate" title={campaign.app_name ?? undefined}>
        {campaign.app_name ?? t("detail.unmapped")}
      </li>
      <li>{osName(campaign.os)}</li>
      <li>
        <span className="rounded-badge bg-neutral-badge px-1.5 py-0.5 text-neutral-badge-fg">{status}</span>
      </li>
      <li className="inline-flex items-center gap-0.5">
        <span className="num">{t("detail.externalId", { id: campaign.external_id })}</span>
        <Tooltip content={t("drawer.copyId")}>
          <Button variant="ghost" iconOnly aria-label={t("drawer.copyId")} onClick={copy} className="size-6">
            <Copy aria-hidden="true" className="size-3.5" />
          </Button>
        </Tooltip>
      </li>
    </ul>
  );
}

interface FreshnessProps {
  daily: DailyReport | undefined;
  failed: boolean;
  range: DateWindow;
}

function Freshness({ daily, failed, range }: FreshnessProps) {
  const { t } = useTranslation("campaigns");
  const stamp = (iso: string | null): string => (iso === null ? null : formatSyncStamp(iso)) ?? t("drawer.never");
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-caption text-foreground-muted">
      <span className="num !text-left">{t("drawer.range", { range: formatRangeCaption(range) })}</span>
      {daily === undefined && failed ? <span>{t("drawer.freshnessUnknown")}</span> : null}
      {daily === undefined && !failed ? <Skeleton className="h-3 w-56" /> : null}
      {daily === undefined ? null : (
        <>
          <span>{t("drawer.deliverySynced", { time: stamp(daily.freshness.delivery_synced_at) })}</span>
          <span>{t("drawer.cohortSynced", { time: stamp(daily.freshness.cohort_synced_at) })}</span>
        </>
      )}
    </div>
  );
}

export function DrawerSubheader({ campaign, campaignError, daily, dailyError, range }: DrawerSubheaderProps) {
  const { t } = useTranslation("campaigns");
  let meta = <Skeleton className="h-5 w-2/3" />;
  if (campaign !== undefined) meta = <Meta campaign={campaign} />;
  else if (campaignError) meta = <p className="text-label font-normal text-destructive">{t("drawer.campaignError")}</p>;
  return (
    <div className="flex flex-col gap-1.5">
      {meta}
      <Freshness daily={daily} failed={dailyError} range={range} />
    </div>
  );
}
