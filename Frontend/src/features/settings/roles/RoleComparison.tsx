import { Check } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { DataTable } from "../../../components/DataTable";
import { Panel } from "../../../components/Panel";
import { usePermissionLabels } from "../access/permissionLabels";
import { buildMatrix } from "../access/permissions";
import { usePermissionCatalog } from "../access/queries";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";
import type { MatrixFeature } from "../access/permissions";

type Role = Schemas["Role"];

function Extent({ role, row }: { role: Role; row: MatrixFeature }) {
  const { t } = useTranslation("settingsAccess");
  const labels = usePermissionLabels();
  const entries = [...row.entries.values()];
  const held = entries.filter((entry) => role.permissions.includes(entry.key));
  if (held.length === 0) {
    return (
      <span className="text-foreground-subtle">
        <span aria-hidden="true">—</span>
        <span className="sr-only">{t("roles.none")}</span>
      </span>
    );
  }
  if (held.length === entries.length) {
    return (
      <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
        <Check aria-hidden="true" strokeWidth={2.5} className="size-3.5" />
        {t("roles.full")}
      </span>
    );
  }
  return (
    <span className="block max-w-[200px] min-w-max py-1.5 sm:min-w-0 sm:whitespace-normal">
      {held.map((entry) => labels.action(entry.action)).join(", ")}
    </span>
  );
}

export function RoleComparison({ roles }: { roles: readonly Role[] }) {
  const { t } = useTranslation("settingsAccess");
  const labels = usePermissionLabels();
  const catalog = usePermissionCatalog();
  const rows = useMemo(() => buildMatrix(catalog.data ?? []).features, [catalog.data]);
  const columns: DataTableColumn<MatrixFeature>[] = [
    {
      id: "feature",
      header: t("roles.area"),
      sticky: true,
      cell: (row) => <span className="font-semibold">{labels.feature(row.feature)}</span>,
    },
    ...roles.map((role): DataTableColumn<MatrixFeature> => ({
      id: role.id,
      header: role.name,
      cell: (row) => <Extent role={role} row={row} />,
    })),
  ];
  return (
    <Panel title={t("roles.compare")} headingLevel={3}>
      <DataTable
        caption={t("roles.compare")}
        columns={columns}
        rows={rows}
        getRowId={(row) => row.feature}
        rowLabel={(row) => labels.feature(row.feature)}
        status={catalog.isPending ? "loading" : catalog.isError ? "error" : "ready"}
        onRetry={() => {
          void catalog.refetch();
        }}
      />
    </Panel>
  );
}
