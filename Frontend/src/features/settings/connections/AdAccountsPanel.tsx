import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { DataTable } from "../../../components/DataTable";
import { ConfirmDialog } from "../../../components/Dialog";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { SelectField } from "../../../components/SelectField";
import { useToast } from "../../../components/Toast";
import { useDebounced } from "../access/useDebounced";

import { useAdAccounts, useTrackAdAccount, useTrackAllAdAccounts } from "./api";
import { formatDateTime, StatusPill, tableStatus } from "./form-kit";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { AdAccountFilter } from "./api";

const PLATFORMS = ["meta", "google", "tiktok"] as const;
const SEARCH_DELAY_MS = 250;
const TRACKED_VALUES = ["all", "tracked", "untracked"] as const;

const isPlatform = (value: string): value is (typeof PLATFORMS)[number] => PLATFORMS.some((item) => item === value);

const isTrackedValue = (value: string): value is AdAccountFilter["tracked"] =>
  TRACKED_VALUES.some((item) => item === value);

function PlatformStatus({ row }: { row: Schemas["AdAccount"] }) {
  const { t } = useTranslation("settingsConnections");
  const checked = formatDateTime(row.status_checked_at);
  const checkedNote = checked === null ? "" : t("adAccounts.status.checkedAt", { time: checked });
  if (row.platform_status === "inactive") {
    return (
      <span title={t("adAccounts.inactiveHint", { reason: row.platform_status_reason ?? "" }) + checkedNote}>
        <StatusPill tone="danger">
          {t(row.is_tracked ? "adAccounts.inactiveTracked" : "adAccounts.inactive")}
        </StatusPill>
      </span>
    );
  }
  if (row.platform_status === "active") {
    return (
      <span title={t("adAccounts.status.activeHint") + checkedNote}>
        <StatusPill tone="success">{t("adAccounts.status.active")}</StatusPill>
      </span>
    );
  }
  return (
    <span title={t("adAccounts.status.unknownHint")}>
      <StatusPill tone="neutral">{t("adAccounts.status.unknown")}</StatusPill>
    </span>
  );
}

function TrackSwitch({ row, canManage }: { row: Schemas["AdAccount"]; canManage: boolean }) {
  const { t } = useTranslation("settingsConnections");
  const { toast } = useToast();
  const track = useTrackAdAccount();
  return (
    <input
      type="checkbox"
      role="switch"
      aria-label={t("adAccounts.toggle", { name: row.name })}
      checked={row.is_tracked}
      disabled={!canManage || track.isPending}
      onChange={(event) => {
        const isTracked = event.target.checked;
        // Not mutate's callbacks: under a tracked filter the refetch drops this row, and they die with it.
        void track.mutateAsync({ id: row.id, isTracked }).then(
          () => {
            toast({ message: isTracked ? t("adAccounts.trackedOn") : t("adAccounts.trackedOff"), kind: "success" });
          },
          () => {
            toast({ message: t("adAccounts.failed"), kind: "error" });
          },
        );
      }}
      className="size-[15px] cursor-pointer accent-primary disabled:cursor-not-allowed"
    />
  );
}

export function AdAccountsPanel({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation("settingsConnections");
  const { t: tc } = useTranslation("settingsCommon");
  const { toast } = useToast();
  const [platform, setPlatform] = useState("all");
  const [tracked, setTracked] = useState<AdAccountFilter["tracked"]>("all");
  const [search, setSearch] = useState("");
  const [bulk, setBulk] = useState<boolean | null>(null);
  const q = useDebounced(search.trim(), SEARCH_DELAY_MS);
  const filter = useMemo<AdAccountFilter>(() => ({ platform, tracked, q }), [platform, tracked, q]);
  const query = useAdAccounts(filter);
  const trackAll = useTrackAllAdAccounts();
  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const total = query.data?.pages[0]?.total ?? 0;
  const isFiltered = platform !== "all" || tracked !== "all" || q !== "";
  const platformLabel = (code: string): string => (isPlatform(code) ? t(`providers.${code}`) : code);
  const scope = [
    platform === "all" ? t("adAccounts.bulk.scopeAll") : platformLabel(platform),
    ...(q === "" ? [] : [t("adAccounts.bulk.scopeSearch", { q })]),
  ].join(", ");

  const columns = useMemo<DataTableColumn<Schemas["AdAccount"]>[]>(
    () => [
      {
        id: "name",
        header: t("adAccounts.columns.name"),
        cell: (row) => (
          <span className="flex flex-col leading-tight">
            <span className="font-medium">{row.name}</span>
            <span className="font-mono text-caption text-foreground-muted">{row.external_id}</span>
          </span>
        ),
      },
      {
        id: "platform",
        header: t("adAccounts.columns.platform"),
        cell: (row) => (isPlatform(row.platform) ? t(`providers.${row.platform}`) : row.platform),
      },
      {
        id: "status",
        header: t("adAccounts.columns.status"),
        cell: (row) => <PlatformStatus row={row} />,
      },
      { id: "currency", header: t("adAccounts.columns.currency"), cell: (row) => row.currency },
      {
        id: "lastSpend",
        header: t("adAccounts.columns.lastSpend"),
        cell: (row) => {
          if (row.last_seen_spend_at === null)
            return <span className="text-foreground-muted">{t("adAccounts.noSpend")}</span>;
          const when = formatDateTime(row.last_seen_spend_at) ?? "";
          return row.is_tracked ? (
            when
          ) : (
            <span className="inline-flex items-center gap-2">
              {when}
              <StatusPill tone="warning">{t("adAccounts.untrackedSpend")}</StatusPill>
            </span>
          );
        },
      },
      {
        id: "tracking",
        header: t("adAccounts.columns.tracking"),
        cell: (row) => <TrackSwitch row={row} canManage={canManage} />,
      },
    ],
    [t, canManage],
  );

  const confirmBulk = (isTracked: boolean) => {
    trackAll.mutate(
      { filter, isTracked },
      {
        onSuccess: ({ updated }) => {
          setBulk(null);
          toast({
            message: t(isTracked ? "adAccounts.bulk.done" : "adAccounts.bulk.doneOff", { count: updated }),
            kind: "success",
          });
        },
        onError: () => {
          setBulk(null);
          toast({ message: t("adAccounts.bulk.failed"), kind: "error" });
        },
      },
    );
  };

  return (
    <Panel
      title={t("adAccounts.title")}
      bodyClassName="p-0"
      actions={
        <span aria-live="polite" className="text-label font-normal text-foreground-muted">
          {query.isSuccess ? t("adAccounts.count", { count: total }) : null}
        </span>
      }
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
        <label className="relative block min-w-0 max-lg:flex-1 lg:w-80">
          <span className="sr-only">{t("adAccounts.search")}</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-foreground-subtle"
          />
          <input
            type="search"
            value={search}
            placeholder={t("adAccounts.searchPlaceholder")}
            title={t("adAccounts.searchHint")}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
            className={cn(
              "h-8 w-full rounded-control border border-border-strong bg-surface pr-2.5 pl-8 text-table",
              "placeholder:text-foreground-subtle hover:border-foreground-subtle",
              q !== "" && "border-primary/50 bg-primary-soft",
            )}
          />
        </label>
        <SelectField
          label={t("adAccounts.platformFilter")}
          value={platform}
          active={platform !== "all"}
          options={[
            { value: "all", label: t("adAccounts.allPlatforms") },
            ...PLATFORMS.map((code) => ({ value: code, label: t(`providers.${code}`) })),
          ]}
          onChange={setPlatform}
        />
        <SelectField
          label={t("adAccounts.trackedFilter")}
          value={tracked}
          active={tracked !== "all"}
          options={TRACKED_VALUES.map((value) => ({ value, label: t(`adAccounts.tracked.${value}`) }))}
          onChange={(value) => {
            if (isTrackedValue(value)) setTracked(value);
          }}
        />
        <span className="ml-auto flex items-center gap-2">
          <Button
            variant="secondary"
            disabled={!canManage || total === 0}
            onClick={() => {
              setBulk(false);
            }}
          >
            {t("adAccounts.untrackAll")}
          </Button>
          <Button
            disabled={!canManage || total === 0}
            onClick={() => {
              setBulk(true);
            }}
          >
            {t("adAccounts.trackAll")}
          </Button>
        </span>
      </div>
      <DataTable
        caption={t("adAccounts.caption")}
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.name}
        status={tableStatus(query)}
        onRetry={() => void query.refetch()}
        emptyState={
          isFiltered ? (
            <EmptyState title={t("adAccounts.emptySearch")} description={t("adAccounts.emptySearchHint")} />
          ) : (
            <EmptyState title={t("adAccounts.empty")} description={t("adAccounts.emptyHint")} />
          )
        }
      />
      <div className="flex items-center gap-2 border-t border-border px-4 py-2.5">
        <p className="text-label font-normal text-foreground-muted">{t("adAccounts.mappingNote")}</p>
        {query.hasNextPage ? (
          <Button
            variant="secondary"
            className="ml-auto"
            loading={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {tc("actions.loadMore")}
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={bulk !== null}
        onOpenChange={(open) => {
          if (!open) setBulk(null);
        }}
        title={t(bulk === false ? "adAccounts.bulk.untrackTitle" : "adAccounts.bulk.trackTitle")}
        description={t(bulk === false ? "adAccounts.bulk.untrackBody" : "adAccounts.bulk.trackBody", {
          count: total,
          scope,
        })}
        confirmLabel={t(bulk === false ? "adAccounts.untrackAll" : "adAccounts.trackAll")}
        destructive={bulk === false}
        loading={trackAll.isPending}
        onConfirm={() => {
          if (bulk !== null) confirmBulk(bulk);
        }}
      />
    </Panel>
  );
}
