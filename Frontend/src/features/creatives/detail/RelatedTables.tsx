import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { formatUsd } from "../../../components/format";
import { Panel } from "../../../components/Panel";
import { PlatformTag } from "../components/PlatformTag";
import { fmt, MetricText } from "../display";

import type { DataTableColumn } from "../../../components/DataTable";
import type { CreativeAd, CreativeCampaign } from "../contract";

const STATUS_CLASS: Record<string, string> = {
  active: "bg-success-soft text-success",
  paused: "bg-neutral-badge text-neutral-badge-fg",
};

function StatusPill({ status }: { status: string }) {
  const { t } = useTranslation("creatives");
  const key = status.toLowerCase();
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-badge px-1.5 text-caption font-medium",
        STATUS_CLASS[key] ?? "bg-neutral-badge text-neutral-badge-fg",
      )}
    >
      {t(`status.${key}`, { defaultValue: status })}
    </span>
  );
}

const campaignSearch = (id: string) => (previous: Record<string, unknown>) => ({ ...previous, campaign: id });

function CampaignLink({ id, name, narrow = false }: { id: string; name: string; narrow?: boolean }) {
  const { t } = useTranslation("creatives");
  return (
    <Link
      to="/campaigns"
      search={campaignSearch(id)}
      aria-label={t("campaigns.open", { name })}
      onClick={(event) => {
        event.stopPropagation();
      }}
      className={cn(
        "block truncate font-medium text-foreground hover:text-primary hover:underline",
        narrow ? "max-w-[220px]" : "max-w-[320px]",
      )}
      title={name}
    >
      {name}
    </Link>
  );
}

export function CampaignsPanel({ campaigns }: { campaigns: readonly CreativeCampaign[] }) {
  const { t } = useTranslation("creatives");
  const navigate = useNavigate();
  const columns: DataTableColumn<CreativeCampaign>[] = [
    {
      id: "campaign",
      header: t("campaigns.campaign"),
      cell: (row) => (
        <div className="min-w-0">
          <CampaignLink id={row.id} name={row.name} />
          <div className="text-caption text-foreground-muted">
            {[row.app_name, row.os === "ios" ? "iOS" : "Android"].filter(Boolean).join(" / ")}
          </div>
        </div>
      ),
    },
    { id: "platform", header: t("columns.platform"), cell: (row) => <PlatformTag platform={row.platform} /> },
    { id: "status", header: t("campaigns.status"), cell: (row) => <StatusPill status={row.status} /> },
    { id: "spend", header: t("columns.spend"), align: "right", cell: (row) => formatUsd(row.spend) },
    {
      id: "impressions",
      header: t("columns.impressions"),
      align: "right",
      cell: (row) => <MetricText metric={row.impressions} format={fmt.integer} />,
    },
  ];
  return (
    <Panel
      title={t("campaigns.title")}
      headingLevel={2}
      bodyClassName="p-0"
      actions={<span className="num text-label text-foreground-muted">{campaigns.length}</span>}
    >
      <DataTable
        caption={t("campaigns.caption")}
        columns={columns}
        rows={campaigns}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.name}
        onRowClick={(row) => {
          void navigate({ to: "/campaigns", search: campaignSearch(row.id) });
        }}
        emptyState={<EmptyState title={t("campaigns.empty")} description={t("campaigns.emptyHint")} />}
        className="[&>div]:max-h-none"
      />
    </Panel>
  );
}

export function AdsPanel({ ads }: { ads: readonly CreativeAd[] }) {
  const { t } = useTranslation("creatives");
  const columns: DataTableColumn<CreativeAd>[] = [
    {
      id: "ad",
      header: t("ads.ad"),
      cell: (row) => (
        <div className="min-w-0">
          <div className="max-w-[240px] truncate font-medium" title={row.name}>
            {row.name}
          </div>
          <div className="num !text-left text-caption font-normal text-foreground-muted">{row.external_id}</div>
        </div>
      ),
    },
    {
      id: "campaign",
      header: t("ads.campaign"),
      cell: (row) => <CampaignLink id={row.campaign_id} name={row.campaign_name} narrow />,
    },
    { id: "status", header: t("campaigns.status"), cell: (row) => <StatusPill status={row.status} /> },
    { id: "spend", header: t("columns.spend"), align: "right", cell: (row) => formatUsd(row.spend) },
  ];
  return (
    <Panel
      title={t("ads.title")}
      headingLevel={2}
      bodyClassName="p-0"
      actions={<span className="num text-label text-foreground-muted">{ads.length}</span>}
    >
      <DataTable
        caption={t("ads.caption")}
        columns={columns}
        rows={ads}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.name}
        emptyState={<EmptyState title={t("ads.empty")} />}
        className="[&>div]:max-h-[26rem]"
      />
    </Panel>
  );
}
