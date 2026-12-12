import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useApps } from "../../../app/api";
import { Button } from "../../../components/Button";
import { Panel } from "../../../components/Panel";
import { SelectField } from "../../../components/SelectField";
import { CheckboxField, FieldGroup, TextField } from "../access/fields";
import { sameSet, toggleInSet } from "../access/permissions";
import { useAccessActions, useRoles } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";

import { OverridesPanel } from "./OverridesPanel";

import type { Schemas } from "../../../api/client";

type UserStatus = Schemas["UserStatus"];

const STATUSES: readonly UserStatus[] = ["active", "disabled", "locked"];

interface UserEditorProps {
  user: Schemas["User"];
  onUserChange: (user: Schemas["User"]) => void;
}

interface ProfileSectionProps extends UserEditorProps {
  roles: readonly Schemas["Role"][];
}

function ProfileSection({ user, roles, onUserChange }: ProfileSectionProps) {
  const { t } = useTranslation("settingsAccess");
  const actions = useAccessActions();
  const run = useRunAction();
  const [name, setName] = useState(user.display_name);
  const [status, setStatus] = useState<UserStatus>(user.status);
  const [roleIds, setRoleIds] = useState<ReadonlySet<string>>(new Set(user.role_ids));
  const [busy, setBusy] = useState(false);
  const nameError = name.trim() === "" ? t("users.create.errorName") : undefined;
  const dirty =
    name.trim() !== user.display_name || status !== user.status || !sameSet(roleIds, new Set(user.role_ids));

  const save = async (): Promise<void> => {
    if (nameError !== undefined) return;
    setBusy(true);
    const result = await run(
      () => actions.updateUser(user.id, { display_name: name.trim(), status, role_ids: [...roleIds] }),
      t("users.updated"),
    );
    setBusy(false);
    if (result.ok) onUserChange(result.value);
  };

  return (
    <Panel title={t("users.profile")} headingLevel={3}>
      <div className="flex flex-col gap-3.5">
        <TextField label={t("users.displayName")} value={name} onChange={setName} error={nameError} />
        <div className="flex flex-col gap-1">
          <span className="text-label text-foreground-muted">{t("users.statusLabel")}</span>
          <SelectField
            label={t("users.statusLabel")}
            value={status}
            options={STATUSES.map((value) => ({ value, label: t(`users.status.${value}`) }))}
            onChange={(value) => {
              setStatus(STATUSES.find((item) => item === value) ?? user.status);
            }}
            className="w-40"
          />
        </div>
        <FieldGroup legend={t("users.rolesLabel")}>
          {roles.map((role) => (
            <CheckboxField
              key={role.id}
              label={role.name}
              checked={roleIds.has(role.id)}
              onChange={() => {
                setRoleIds(toggleInSet(role.id, roleIds));
              }}
            />
          ))}
        </FieldGroup>
        <div className="flex justify-end">
          <Button
            loading={busy}
            disabled={!dirty}
            onClick={() => {
              void save();
            }}
          >
            {t("action.save")}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function ScopeSection({ user, onUserChange }: Pick<UserEditorProps, "user" | "onUserChange">) {
  const { t } = useTranslation("settingsAccess");
  const apps = useApps();
  const actions = useAccessActions();
  const run = useRunAction();
  const [all, setAll] = useState(user.app_scope.all);
  const [appIds, setAppIds] = useState<ReadonlySet<string>>(new Set(user.app_scope.app_ids));
  const [busy, setBusy] = useState(false);
  const dirty = all !== user.app_scope.all || (!all && !sameSet(appIds, new Set(user.app_scope.app_ids)));

  const save = async (): Promise<void> => {
    setBusy(true);
    const result = await run(
      () => actions.updateAppScope(user.id, { all, app_ids: all ? [] : [...appIds] }),
      t("users.updated"),
    );
    setBusy(false);
    if (result.ok) onUserChange({ ...user, app_scope: { all: result.value.all, app_ids: result.value.app_ids } });
  };

  return (
    <Panel title={t("users.scopeLabel")} headingLevel={3}>
      <div className="flex flex-col gap-3">
        <div role="radiogroup" aria-label={t("users.scopeLabel")} className="flex flex-wrap gap-x-4">
          {[true, false].map((value) => (
            <label key={String(value)} className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-table">
              <input
                type="radio"
                name={`scope-${user.id}`}
                checked={all === value}
                onChange={() => {
                  setAll(value);
                }}
                className="size-[15px] accent-primary"
              />
              {value ? t("users.scopeModeAll") : t("users.scopeModeSelected")}
            </label>
          ))}
        </div>
        {all ? null : (
          <FieldGroup legend={t("users.appsLabel")}>
            {apps.data === undefined || apps.data.length === 0 ? (
              <p className="text-table text-foreground-muted">{t("users.appsEmpty")}</p>
            ) : (
              apps.data.map((app) => (
                <CheckboxField
                  key={app.id}
                  label={app.name}
                  checked={appIds.has(app.id)}
                  onChange={() => {
                    setAppIds(toggleInSet(app.id, appIds));
                  }}
                />
              ))
            )}
          </FieldGroup>
        )}
        <div className="flex justify-end">
          <Button
            loading={busy}
            disabled={!dirty}
            onClick={() => {
              void save();
            }}
          >
            {t("action.save")}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

export function UserEditor({ user, onUserChange }: UserEditorProps) {
  const { t } = useTranslation("settingsAccess");
  const roles = useRoles();
  return (
    <QueryBoundary query={roles} rows={6}>
      {(loaded) => (
        <div className="flex flex-col gap-4">
          <ProfileSection user={user} roles={loaded} onUserChange={onUserChange} />
          <ScopeSection user={user} onUserChange={onUserChange} />
          <Panel title={t("users.overridesLabel")} headingLevel={3}>
            <OverridesPanel user={user} roles={loaded} />
          </Panel>
        </div>
      )}
    </QueryBoundary>
  );
}
