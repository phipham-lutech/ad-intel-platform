import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../app/permissions";
import { Button } from "../../../components/Button";
import { Drawer } from "../../../components/Drawer";
import { EmptyState } from "../../../components/EmptyState";
import { Badge } from "../access/fields";
import { useRoles } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { RoleSteps } from "../access/RoleSteps";
import { SettingsPane } from "../connections/form-kit";

import { CustomRoles } from "./CustomRoles";
import { RoleComparison } from "./RoleComparison";
import { RoleEditor } from "./RoleEditor";
import { byLevel, RoleLadder } from "./RoleLadder";

import type { Schemas } from "../../../api/client";

type Role = Schemas["Role"];
type Editing = { kind: "new" } | { kind: "edit"; role: Role };

function RoleOverview({ roles, onSelect }: { roles: readonly Role[]; onSelect: (role: Role) => void }) {
  const { t } = useTranslation("settingsAccess");
  if (roles.length === 0) return <EmptyState title={t("roles.empty")} />;
  const system = roles.filter((role) => role.is_system).sort(byLevel);
  const custom = roles.filter((role) => !role.is_system);
  return (
    <div className="flex min-w-0 flex-col gap-7">
      <RoleLadder roles={system} onSelect={onSelect} />
      <CustomRoles roles={custom} onSelect={onSelect} />
      <RoleComparison roles={[...system, ...custom]} />
    </div>
  );
}

export function RolesPage() {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const roles = useRoles();
  const [editing, setEditing] = useState<Editing | null>(null);
  const edited = editing?.kind === "edit" ? editing.role : null;

  return (
    <SettingsPane
      section="roles"
      actions={
        access.holds("roles.create") && access.isAdmin ? (
          <Button
            className="max-sm:w-full"
            onClick={() => {
              setEditing({ kind: "new" });
            }}
          >
            <Plus aria-hidden="true" className="size-4" />
            {t("roles.add")}
          </Button>
        ) : undefined
      }
    >
      <QueryBoundary query={roles} rows={6}>
        {(loaded) => (
          <RoleOverview
            roles={loaded}
            onSelect={(role) => {
              setEditing({ kind: "edit", role });
            }}
          />
        )}
      </QueryBoundary>
      <Drawer
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        title={edited === null ? t("roles.newRole") : edited.name}
        subheader={
          edited === null ? null : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-table font-normal text-foreground-muted">
              <RoleSteps
                name={t("roles.manages", { who: t(`roles.levels.${edited.level}`) })}
                level={edited.level}
                className="text-foreground"
              />
              <span className="num">{t("roles.userCount", { count: edited.user_count })}</span>
              {edited.is_system ? <Badge>{t("roles.system")}</Badge> : null}
            </div>
          )
        }
        size="wide"
      >
        {editing === null ? null : (
          <RoleEditor
            key={edited === null ? "new" : edited.id}
            role={edited}
            onSaved={(role) => {
              setEditing({ kind: "edit", role });
            }}
            onDeleted={() => {
              setEditing(null);
            }}
          />
        )}
      </Drawer>
    </SettingsPane>
  );
}
