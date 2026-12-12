import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { SelectField } from "../../../components/SelectField";
import { useToast } from "../../../components/Toast";

import { useAdAccounts, useTrackAdAccount } from "./api";
import { formatDateTime, StatusPill, tableStatus } from "./form-kit";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { AdAccountFilter } from "./api";

const PLATFORMS = ["meta", "google", "tiktok"] as const;
const TRACKED_VALUES = ["all", "tracked", "untracked"] as const;

const isTrackedValue = (value: string): value is AdAccountFilter["tracked"] =>
  TRACKED_VALUES.some((item) => item === value);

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
        track.mutate(
          { id: row.id, isTracked },
          {
            onSuccess: () => {
              toast({ message: isTracked ? t("adAccounts.trackedOn") : t("adAccounts.trackedOff"), kind: "success" });
            },
            onError: () => {
              toast({ message: t("adAccounts.failed"), kind: "error" });
            },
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
  const [filter, setFilter] = useState<AdAccountFilter>({ platform: "all", tracked: "all" });
  const query = useAdAccounts(filter);
  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);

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
      { id: "platform", header: t("adAccounts.columns.platform"), cell: (row) => row.platform },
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

  return (
    <Panel
      title={t("adAccounts.title")}
      bodyClassName="p-0"
      actions={
        <>
          <SelectField
            label={t("adAccounts.platformFilter")}
            value={filter.platform}
            options={[
              { value: "all", label: t("adAccounts.allPlatforms") },
              ...PLATFORMS.map((platform) => ({ value: platform, label: t(`providers.${platform}`) })),
            ]}
            onChange={(platform) => {
              setFilter((current) => ({ ...current, platform }));
            }}
          />
          <SelectField
            label={t("adAccounts.trackedFilter")}
            value={filter.tracked}
            options={TRACKED_VALUES.map((value) => ({ value, label: t(`adAccounts.tracked.${value}`) }))}
            onChange={(tracked) => {
              if (isTrackedValue(tracked)) setFilter((current) => ({ ...current, tracked }));
            }}
          />
        </>
      }
    >
      <DataTable
        caption={t("adAccounts.caption")}
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.name}
        status={tableStatus(query)}
        onRetry={() => void query.refetch()}
        emptyState={<EmptyState title={t("adAccounts.empty")} description={t("adAccounts.emptyHint")} />}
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
    </Panel>
  );
}
