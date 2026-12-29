import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../app/permissions";
import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { Drawer } from "../../../components/Drawer";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { Badge } from "../access/fields";
import { useRoles } from "../access/queries";

import { RoleEditor } from "./RoleEditor";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

type Role = Schemas["Role"];
type Editing = { kind: "new" } | { kind: "edit"; role: Role };

export function RolesPage() {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const roles = useRoles();
  const [editing, setEditing] = useState<Editing | null>(null);
  const status = roles.isPending ? "loading" : roles.isError ? "error" : "ready";

  const columns: DataTableColumn<Role>[] = [
    {
      id: "name",
      header: t("roles.col.name"),
      grow: true,
      cell: (role) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{role.name}</span>
          {role.is_system ? <Badge>{t("roles.system")}</Badge> : null}
        </span>
      ),
    },
    { id: "users", header: t("roles.col.users"), align: "right", cell: (role) => role.user_count },
    { id: "permissions", header: t("roles.col.permissions"), align: "right", cell: (role) => role.permissions.length },
    {
      id: "twoFactor",
      header: t("roles.col.twoFactor"),
      cell: (role) => (role.require_2fa ? t("roles.twoFactorOn") : t("roles.twoFactorOff")),
    },
  ];

  return (
    <Panel
      title={t("roles.caption")}
      actions={
        access.holds("roles.create") ? (
          <Button
            onClick={() => {
              setEditing({ kind: "new" });
            }}
          >
            <Plus aria-hidden="true" className="size-4" />
            {t("roles.add")}
          </Button>
        ) : undefined
      }
      bodyClassName="p-0"
    >
      <DataTable
        caption={t("roles.caption")}
        columns={columns}
        rows={roles.data ?? []}
        getRowId={(role) => role.id}
        rowLabel={(role) => role.name}
        status={status}
        onRowClick={(role) => {
          setEditing({ kind: "edit", role });
        }}
        onRetry={() => {
          void roles.refetch();
        }}
        emptyState={<EmptyState title={t("roles.empty")} />}
      />
      <Drawer
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        title={editing?.kind === "edit" ? editing.role.name : t("roles.newRole")}
        size="wide"
      >
        {editing === null ? null : (
          <RoleEditor
            key={editing.kind === "edit" ? editing.role.id : "new"}
            role={editing.kind === "edit" ? editing.role : null}
            onSaved={(role) => {
              setEditing({ kind: "edit", role });
            }}
            onDeleted={() => {
              setEditing(null);
            }}
          />
        )}
      </Drawer>
    </Panel>
  );
}
