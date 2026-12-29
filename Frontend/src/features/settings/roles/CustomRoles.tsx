import { useTranslation } from "react-i18next";

import { DataTable } from "../../../components/DataTable";
import { Panel } from "../../../components/Panel";
import { RoleSteps } from "../access/RoleSteps";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

type Role = Schemas["Role"];

interface CustomRolesProps {
  roles: readonly Role[];
  onSelect: (role: Role) => void;
}

export function CustomRoles({ roles, onSelect }: CustomRolesProps) {
  const { t } = useTranslation("settingsAccess");
  const columns: DataTableColumn<Role>[] = [
    {
      id: "name",
      header: t("roles.col.name"),
      grow: true,
      cell: (role) => <RoleSteps name={role.name} level={role.level} />,
    },
    { id: "level", header: t("roles.col.level"), cell: (role) => t(`roles.levels.${role.level}`) },
    { id: "users", header: t("roles.col.users"), align: "right", cell: (role) => role.user_count },
    { id: "permissions", header: t("roles.col.permissions"), align: "right", cell: (role) => role.permissions.length },
    {
      id: "twoFactor",
      header: t("roles.col.twoFactor"),
      cell: (role) => (role.require_2fa ? t("roles.twoFactorOn") : t("roles.twoFactorOff")),
    },
  ];
  return (
    <Panel title={t("roles.custom")} headingLevel={3}>
      {roles.length === 0 ? (
        <p className="text-table text-foreground-muted">
          {t("roles.customEmpty")}. {t("roles.customEmptyHint")}
        </p>
      ) : (
        <DataTable
          caption={t("roles.custom")}
          columns={columns}
          rows={roles}
          getRowId={(role) => role.id}
          rowLabel={(role) => role.name}
          status="ready"
          onRowClick={onSelect}
        />
      )}
    </Panel>
  );
}
