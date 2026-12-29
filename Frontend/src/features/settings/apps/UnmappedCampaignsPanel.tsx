import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { SelectField } from "../../../components/SelectField";
import { useToast } from "../../../components/Toast";
import { tableStatus } from "../connections/form-kit";

import { useAllApps, useAssignCampaignApp, useUnmappedCampaigns } from "./api";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

function AssignCell({ row }: { row: Schemas["UnmappedCampaign"] }) {
  const { t } = useTranslation("settingsApps");
  const { t: tc } = useTranslation("settingsCommon");
  const { toast } = useToast();
  const apps = useAllApps();
  const assign = useAssignCampaignApp();
  const [selected, setSelected] = useState("");

  const options = useMemo(
    () => [
      { value: "", label: t("unmapped.choose") },
      ...(apps.data ?? []).map((app) => ({ value: app.id, label: `${app.name} · ${tc(`os.${app.os}`)}` })),
    ],
    [apps.data, t, tc],
  );

  return (
    <span className="inline-flex items-center gap-2">
      <SelectField
        label={t("unmapped.assignLabel", { name: row.name })}
        value={selected}
        options={options}
        className="w-[220px]"
        onChange={setSelected}
      />
      <Button
        variant="secondary"
        disabled={selected === ""}
        loading={assign.isPending}
        onClick={() => {
          // The assigned campaign leaves the list once it is refetched, which unmounts this cell before the mutation
          // settles; mutate's own callbacks would then be dropped, so the toast hangs on the promise instead.
          void assign.mutateAsync({ campaignId: row.id, appId: selected }).then(
            () => {
              toast({ message: t("unmapped.assigned", { name: row.name }), kind: "success" });
            },
            () => {
              toast({ message: tc("errors.generic"), kind: "error" });
            },
          );
        }}
      >
        {t("unmapped.assignAction")}
      </Button>
    </span>
  );
}

export function UnmappedCampaignsPanel({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation("settingsApps");
  const { t: tc } = useTranslation("settingsCommon");
  const campaigns = useUnmappedCampaigns();
  const rows = useMemo(() => campaigns.data?.pages.flatMap((page) => page.items) ?? [], [campaigns.data]);
  const total = campaigns.data?.pages[0]?.total ?? 0;

  const columns = useMemo<DataTableColumn<Schemas["UnmappedCampaign"]>[]>(
    () => [
      {
        id: "name",
        header: t("unmapped.columns.name"),
        grow: true,
        cell: (row) => (
          <span className="block truncate font-semibold" title={row.name}>
            {row.name}
          </span>
        ),
      },
      { id: "platform", header: t("unmapped.columns.platform"), cell: (row) => row.platform },
      {
        id: "adAccount",
        header: t("unmapped.columns.adAccount"),
        cell: (row) => (
          <span className="block max-w-60 truncate" title={row.ad_account_name}>
            {row.ad_account_name}
          </span>
        ),
      },
      ...(canManage
        ? [
            {
              id: "assign",
              header: t("unmapped.columns.assign"),
              cell: (row: Schemas["UnmappedCampaign"]) => <AssignCell row={row} />,
            },
          ]
        : []),
    ],
    [t, canManage],
  );

  return (
    <Panel
      title={t("unmapped.title")}
      headingLevel={3}
      actions={
        <span aria-live="polite" className="text-label font-normal text-foreground-muted">
          {campaigns.isSuccess && total > 0 ? t("unmapped.count", { count: total }) : t("unmapped.scopeNote")}
        </span>
      }
    >
      <DataTable
        caption={t("unmapped.caption")}
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.name}
        status={tableStatus(campaigns)}
        onRetry={() => void campaigns.refetch()}
        emptyState={<EmptyState title={t("unmapped.empty")} description={t("unmapped.emptyHint")} />}
      />
      {campaigns.hasNextPage ? (
        <div className="flex justify-end pt-3">
          <Button
            variant="secondary"
            loading={campaigns.isFetchingNextPage}
            onClick={() => void campaigns.fetchNextPage()}
          >
            {tc("actions.loadMore")}
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}
