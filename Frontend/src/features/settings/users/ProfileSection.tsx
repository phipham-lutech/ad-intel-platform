import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../app/permissions";
import { Button } from "../../../components/Button";
import { Panel } from "../../../components/Panel";
import { Badge, LabelledSelect, TextField } from "../access/fields";
import { sameSet } from "../access/permissions";
import { useAccessActions } from "../access/queries";
import { useRunAction } from "../access/StepUp";

import { RoleSelect } from "./RoleSelect";

import type { Schemas } from "../../../api/client";

const STATUSES = ["active", "disabled"] as const;
type EditableStatus = (typeof STATUSES)[number];

const editableStatus = (user: Schemas["User"]): EditableStatus => (user.status === "disabled" ? "disabled" : "active");

interface ProfileSectionProps {
  user: Schemas["User"];
  roles: readonly Schemas["Role"][];
  roleIds: string[];
  canEdit: boolean;
  isSelf: boolean;
  onRoleIdsChange: (roleIds: string[]) => void;
  onUserChange: (user: Schemas["User"]) => void;
}

export function ProfileSection({
  user,
  roles,
  roleIds,
  canEdit,
  isSelf,
  onRoleIdsChange,
  onUserChange,
}: ProfileSectionProps) {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const actions = useAccessActions();
  const run = useRunAction();
  const [name, setName] = useState(user.display_name);
  const [status, setStatus] = useState<EditableStatus>(editableStatus(user));
  const [busy, setBusy] = useState(false);
  const nameError = name.trim() === "" ? t("users.create.errorName") : undefined;
  const changes: Schemas["UserUpdate"] = {
    ...(name.trim() === user.display_name ? {} : { display_name: name.trim() }),
    ...(status === editableStatus(user) ? {} : { status }),
    ...(sameSet(new Set(roleIds), new Set(user.role_ids)) ? {} : { role_ids: roleIds }),
  };
  const nextLevel = roles.find((role) => roleIds.includes(role.id))?.level ?? user.role_level;
  const roleHint = (): string | undefined => {
    if (canEdit && !access.isAdmin) return t("users.roleAdminOnly");
    if (nextLevel === user.role_level) return undefined;
    if (user.teams.length > 0) {
      return t("users.roleLeavesTeam", { teams: user.teams.map((team) => team.name).join(", ") });
    }
    return nextLevel === "system" ? t("users.roleToSystem") : undefined;
  };
  const dirty = Object.keys(changes).length > 0;

  const update = async (body: Schemas["UserUpdate"], message: string): Promise<void> => {
    setBusy(true);
    const result = await run(() => actions.updateUser(user.id, body), message);
    setBusy(false);
    if (result.ok) onUserChange(result.value);
  };

  return (
    <Panel title={t("users.profile")} headingLevel={3}>
      <div className="flex flex-col gap-3.5">
        {user.status === "locked" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="warning">{t("users.status.locked")}</Badge>
            <p className="min-w-0 flex-1 basis-56 text-table text-foreground-muted">{t("users.lockedNote")}</p>
            {canEdit ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  void update({ status: "active" }, t("users.unlocked"));
                }}
              >
                {t("users.unlock")}
              </Button>
            ) : null}
          </div>
        ) : null}
        <div className="grid items-start gap-3.5 md:grid-cols-3">
          <TextField
            label={t("users.displayName")}
            value={name}
            onChange={setName}
            error={nameError}
            disabled={!canEdit}
          />
          <RoleSelect
            roles={isSelf ? roles.filter((role) => role.level === user.role_level) : roles}
            value={roleIds}
            onChange={onRoleIdsChange}
            disabled={!canEdit || !access.isAdmin || busy}
            hint={roleHint()}
          />
          <LabelledSelect
            label={t("users.statusLabel")}
            value={status}
            options={STATUSES.map((value) => ({ value, label: t(`users.status.${value}`) }))}
            onChange={(value) => {
              setStatus(STATUSES.find((item) => item === value) ?? status);
            }}
            disabled={!canEdit || isSelf}
            hint={canEdit && isSelf ? t("users.statusSelf") : undefined}
          />
        </div>
        {canEdit ? (
          <div className="flex justify-end">
            <Button
              loading={busy}
              disabled={!dirty || nameError !== undefined}
              onClick={() => {
                void update(changes, t("users.updated"));
              }}
            >
              {t("action.save")}
            </Button>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
