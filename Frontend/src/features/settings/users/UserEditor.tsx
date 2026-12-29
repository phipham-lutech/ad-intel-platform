import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../app/permissions";
import { Panel } from "../../../components/Panel";
import { DangerAction, DangerZone } from "../access/DangerZone";
import { sameSet } from "../access/permissions";
import { useAccessActions, useRoles } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";

import { OverridesPanel } from "./OverridesPanel";
import { ProfileSection } from "./ProfileSection";
import { ScopeSection } from "./ScopeSection";

import type { Schemas } from "../../../api/client";

interface UserEditorProps {
  user: Schemas["User"];
  onUserChange: (user: Schemas["User"]) => void;
  onDeleted: () => void;
}

function UserDangerZone({ user, onUserChange, onDeleted }: UserEditorProps) {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const actions = useAccessActions();
  const run = useRunAction();
  const mayDelete = access.holds("users.delete") && (access.isSuperAdmin || !user.is_super_admin);
  const name = user.display_name;
  if (!mayDelete && !access.isSuperAdmin) return null;

  const flag = user.is_super_admin ? "revoke" : "grant";
  return (
    <DangerZone title={t("users.danger")}>
      {access.isSuperAdmin ? (
        <DangerAction
          label={t(`users.${flag}SuperAdmin`)}
          hint={t(`users.${flag}SuperAdminHint`)}
          confirmTitle={t(`users.${flag}SuperAdminTitle`, { name })}
          confirmBody={t(`users.${flag}SuperAdminHint`)}
          destructive={user.is_super_admin}
          onConfirm={async () => {
            const result = await run(
              () => actions.updateUser(user.id, { is_super_admin: !user.is_super_admin }),
              t("users.updated"),
            );
            if (result.ok) onUserChange(result.value);
          }}
        />
      ) : null}
      {mayDelete ? (
        <DangerAction
          label={t("users.delete")}
          hint={t("users.deleteHint")}
          confirmTitle={t("users.deleteTitle", { name })}
          confirmBody={t("users.deleteHint")}
          destructive
          onConfirm={async () => {
            const result = await run(() => actions.deleteUser(user.id), t("users.deleted"));
            if (result.ok) onDeleted();
          }}
        />
      ) : null}
    </DangerZone>
  );
}

function UserSections({ user, roles, onUserChange, onDeleted }: UserEditorProps & { roles: Schemas["Role"][] }) {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const [roleIds, setRoleIds] = useState<string[]>(user.role_ids);
  const isSelf = access.userId === user.id;
  const outranked = user.is_super_admin && !access.isSuperAdmin;
  const canEdit = access.holds("users.update") && !outranked;
  const roleSaved = sameSet(new Set(roleIds), new Set(user.role_ids));

  return (
    <div className="flex flex-col gap-4">
      {access.ready && !canEdit ? (
        <p className="text-table text-foreground-muted">
          {outranked ? t("users.readOnlySuperAdmin") : t("users.readOnly")}
        </p>
      ) : null}
      <ProfileSection
        user={user}
        roles={roles}
        roleIds={roleIds}
        canEdit={canEdit}
        isSelf={isSelf}
        onRoleIdsChange={setRoleIds}
        onUserChange={onUserChange}
      />
      {user.is_super_admin ? (
        <Panel title={t("users.superAdmin")} headingLevel={3}>
          <p className="text-table text-foreground-muted">{t("users.superAdminNote")}</p>
        </Panel>
      ) : (
        <>
          <ScopeSection user={user} canEdit={canEdit} onUserChange={onUserChange} />
          <Panel title={t("users.overridesLabel")} headingLevel={3}>
            <OverridesPanel user={user} roles={roles} roleIds={roleIds} roleSaved={roleSaved} canEdit={canEdit} />
          </Panel>
        </>
      )}
      {access.ready && !isSelf ? (
        <UserDangerZone user={user} onUserChange={onUserChange} onDeleted={onDeleted} />
      ) : null}
    </div>
  );
}

export function UserEditor(props: UserEditorProps) {
  const roles = useRoles();
  return (
    <QueryBoundary query={roles} rows={6}>
      {(loaded) => <UserSections {...props} roles={loaded} />}
    </QueryBoundary>
  );
}
