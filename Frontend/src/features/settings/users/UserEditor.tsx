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

function UserDangerZone({ user, onDeleted }: Pick<UserEditorProps, "user" | "onDeleted">) {
  const { t } = useTranslation("settingsAccess");
  const actions = useAccessActions();
  const run = useRunAction();
  return (
    <DangerZone title={t("users.danger")}>
      <DangerAction
        label={t("users.delete")}
        hint={t("users.deleteHint")}
        confirmTitle={t("users.deleteTitle", { name: user.display_name })}
        confirmBody={t("users.deleteHint")}
        destructive
        onConfirm={async () => {
          const result = await run(() => actions.deleteUser(user.id), t("users.deleted"));
          if (result.ok) onDeleted();
        }}
      />
    </DangerZone>
  );
}

function UserSections({ user, roles, onUserChange, onDeleted }: UserEditorProps & { roles: Schemas["Role"][] }) {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const [roleIds, setRoleIds] = useState<string[]>(user.role_ids);
  const isSelf = access.userId === user.id;
  const isSystemAdmin = user.role_level === "system";
  const outranked = isSystemAdmin && !access.isSystemAdmin;
  const canEdit = access.holds("users.update") && !outranked;
  const mayDelete = access.ready && access.holds("users.delete") && access.isAdmin && !outranked && !isSelf;
  const roleSaved = sameSet(new Set(roleIds), new Set(user.role_ids));

  return (
    <div className="flex flex-col gap-7">
      {access.ready && !canEdit ? (
        <p role="note" className="rounded-control bg-surface-muted px-3 py-2 text-table text-foreground-muted">
          {outranked ? t("users.readOnlySystemAdmin") : t("users.readOnly")}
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
      {isSystemAdmin ? (
        <Panel title={t("users.fullAccess")} headingLevel={3}>
          <p className="text-table text-foreground-muted">{t("users.systemAdminNote")}</p>
        </Panel>
      ) : (
        <>
          <ScopeSection user={user} canEdit={canEdit} onUserChange={onUserChange} />
          <Panel title={t("users.overridesLabel")} headingLevel={3}>
            <OverridesPanel user={user} roles={roles} roleIds={roleIds} roleSaved={roleSaved} canEdit={canEdit} />
          </Panel>
        </>
      )}
      {mayDelete ? <UserDangerZone user={user} onDeleted={onDeleted} /> : null}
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
