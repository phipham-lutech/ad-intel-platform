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
  with_issues: "bg-warning-soft text-warning",
  disapproved: "bg-warning-soft text-warning",
  pending_billing_info: "bg-warning-soft text-warning",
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

function CampaignLink({ id, name }: { id: string; name: string }) {
  const { t } = useTranslation("creatives");
  return (
    <Link
      to="/campaigns"
      search={campaignSearch(id)}
      aria-label={t("campaigns.open", { name })}
      onClick={(event) => {
        event.stopPropagation();
      }}
      className="block truncate font-medium text-foreground hover:text-primary hover:underline"
      title={name}
    >
      {name}
    </Link>
  );
}

type DeliveryRow =
  | { kind: "campaign"; id: string; name: string; campaign: CreativeCampaign | null }
  | { kind: "ad"; id: string; campaignId: string; ad: CreativeAd };

// Each Campaign is followed by its Ads, so status and figures sit in one set of columns. An Ad whose Campaign has no
// Delivery in the range still gets a Campaign row, named from the Ad, without figures.
export const buildDeliveryRows = (
  campaigns: readonly CreativeCampaign[],
  ads: readonly CreativeAd[],
): DeliveryRow[] => {
  const byCampaign = new Map<string, CreativeAd[]>();
  for (const ad of ads) byCampaign.set(ad.campaign_id, [...(byCampaign.get(ad.campaign_id) ?? []), ad]);
  const groups: { id: string; name: string; campaign: CreativeCampaign | null }[] = campaigns.map((campaign) => ({
    id: campaign.id,
    name: campaign.name,
    campaign,
  }));
  const known = new Set(campaigns.map((campaign) => campaign.id));
  for (const ad of ads) {
    if (known.has(ad.campaign_id)) continue;
    known.add(ad.campaign_id);
    groups.push({ id: ad.campaign_id, name: ad.campaign_name, campaign: null });
  }
  return groups.flatMap((group) => [
    { kind: "campaign" as const, ...group },
    ...(byCampaign.get(group.id) ?? []).map((ad) => ({
      kind: "ad" as const,
      id: `ad-${ad.id}`,
      campaignId: group.id,
      ad,
    })),
  ]);
};

const campaignIdOf = (row: DeliveryRow): string => (row.kind === "campaign" ? row.id : row.campaignId);

function NameCell({ row }: { row: DeliveryRow }) {
  if (row.kind === "ad") {
    return (
      <div className="ml-1 min-w-0 border-l border-border-strong pl-3">
        <div className="truncate" title={row.ad.name}>
          {row.ad.name}
        </div>
        <div className="num !text-left text-caption font-normal text-foreground-muted">{row.ad.external_id}</div>
      </div>
    );
  }
  const meta = row.campaign
    ? [row.campaign.app_name, row.campaign.os === "ios" ? "iOS" : "Android"].filter(Boolean).join(" / ")
    : "";
  return (
    <div className="min-w-0">
      <CampaignLink id={row.id} name={row.name} />
      {meta === "" ? null : <div className="text-caption text-foreground-muted">{meta}</div>}
    </div>
  );
}

interface DeliveryPanelProps {
  campaigns: readonly CreativeCampaign[];
  ads: readonly CreativeAd[];
}

export function CampaignsPanel({ campaigns, ads }: DeliveryPanelProps) {
  const { t } = useTranslation("creatives");
  const navigate = useNavigate();
  const rows = buildDeliveryRows(campaigns, ads);
  const columns: DataTableColumn<DeliveryRow>[] = [
    { id: "name", header: t("campaigns.name"), grow: true, cell: (row) => <NameCell row={row} /> },
    {
      id: "platform",
      header: t("columns.platform"),
      cell: (row) =>
        row.kind === "campaign" && row.campaign ? <PlatformTag platform={row.campaign.platform} /> : null,
    },
    {
      id: "status",
      header: t("campaigns.status"),
      cell: (row) => {
        const status = row.kind === "ad" ? row.ad.status : row.campaign?.status;
        return status === undefined ? null : <StatusPill status={status} />;
      },
    },
    {
      id: "spend",
      header: t("columns.spend"),
      align: "right",
      cell: (row) => {
        if (row.kind === "ad") return <span className="font-normal">{formatUsd(row.ad.spend)}</span>;
        return row.campaign ? formatUsd(row.campaign.spend) : null;
      },
    },
    {
      id: "impressions",
      header: t("columns.impressions"),
      align: "right",
      cell: (row) =>
        row.kind === "campaign" && row.campaign ? (
          <MetricText metric={row.campaign.impressions} format={fmt.integer} />
        ) : null,
    },
  ];
  return (
    <Panel
      title={t("campaigns.title")}
      headingLevel={2}
      bodyClassName="p-0"
      actions={
        <span className="num text-label font-normal text-foreground-muted">
          {t("campaigns.count", { campaigns: campaigns.length, ads: ads.length })}
        </span>
      }
    >
      <DataTable
        caption={t("campaigns.caption")}
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => (row.kind === "ad" ? row.ad.name : row.name)}
        onRowClick={(row) => {
          void navigate({ to: "/campaigns", search: campaignSearch(campaignIdOf(row)) });
        }}
        emptyState={<EmptyState title={t("campaigns.empty")} description={t("campaigns.emptyHint")} />}
        className="[&>div]:max-h-[32rem]"
      />
    </Panel>
  );
}
