import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../app/permissions";
import { Button } from "../../../components/Button";
import { DangerAction, DangerZone } from "../access/DangerZone";
import { CheckboxField, TextField } from "../access/fields";
import { PermissionMatrix } from "../access/PermissionMatrix";
import { sameSet, setInSet, toggleInSet } from "../access/permissions";
import { useAccessActions, usePermissionCatalog } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";
import { usePermissionLock } from "../access/usePermissionLock";

import type { Schemas } from "../../../api/client";

interface RoleEditorProps {
  role: Schemas["Role"] | null;
  onSaved: (role: Schemas["Role"]) => void;
  onDeleted: () => void;
}

function RoleDangerZone({ role, onDeleted }: { role: Schemas["Role"]; onDeleted: () => void }) {
  const { t } = useTranslation("settingsAccess");
  const actions = useAccessActions();
  const run = useRunAction();
  const blocked = role.is_system
    ? t("roles.deleteSystem")
    : role.user_count > 0
      ? t("roles.deleteInUse", { count: role.user_count })
      : null;
  return (
    <DangerZone title={t("roles.danger")}>
      <DangerAction
        label={t("roles.delete")}
        hint={blocked ?? t("roles.deleteHint")}
        confirmTitle={t("roles.deleteTitle", { name: role.name })}
        confirmBody={t("roles.deleteBody")}
        destructive
        disabled={blocked !== null}
        onConfirm={async () => {
          const result = await run(() => actions.deleteRole(role.id), t("roles.deleted"));
          if (result.ok) onDeleted();
        }}
      />
    </DangerZone>
  );
}

function RoleForm({
  role,
  catalog,
  onSaved,
  onDeleted,
}: RoleEditorProps & { catalog: readonly Schemas["PermissionEntry"][] }) {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const actions = useAccessActions();
  const run = useRunAction();
  const [name, setName] = useState(role?.name ?? "");
  const [require2fa, setRequire2fa] = useState(role?.require_2fa ?? false);
  const [granted, setGranted] = useState<ReadonlySet<string>>(new Set(role?.permissions ?? []));
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const canEdit = role === null || access.holds("roles.update");
  const isLocked = usePermissionLock(new Set(role?.permissions ?? []));
  const nameError = name.trim() === "" ? t("roles.nameError") : undefined;
  const dirty =
    role === null ||
    name.trim() !== role.name ||
    require2fa !== role.require_2fa ||
    !sameSet(granted, new Set(role.permissions));

  const save = async (): Promise<void> => {
    setSubmitted(true);
    if (nameError !== undefined) return;
    setBusy(true);
    const body = { name: name.trim(), require_2fa: require2fa, permissions: [...granted] };
    const result = await run(
      () => (role === null ? actions.createRole(body) : actions.updateRole(role.id, body)),
      role === null ? t("roles.created") : t("roles.updated"),
    );
    setBusy(false);
    if (result.ok) onSaved(result.value);
  };

  return (
    <div className="flex flex-col gap-4">
      {access.ready && !canEdit ? <p className="text-table text-foreground-muted">{t("roles.readOnly")}</p> : null}
      <TextField
        label={t("roles.name")}
        value={name}
        onChange={setName}
        error={submitted ? nameError : undefined}
        autoFocus={role === null}
        disabled={!canEdit}
      />
      <CheckboxField
        label={t("roles.requireTwoFactor")}
        checked={require2fa}
        onChange={setRequire2fa}
        disabled={!canEdit}
      />
      <section aria-label={t("roles.editorTitle")}>
        <PermissionMatrix
          catalog={catalog}
          stateOf={(key) => (granted.has(key) ? "on" : "off")}
          onToggle={(key) => {
            setGranted(toggleInSet(key, granted));
          }}
          onSetFeature={(keys, on) => {
            setGranted(setInSet(keys, on, granted));
          }}
          isLocked={isLocked}
          readOnly={!canEdit}
          disabled={busy}
          hasOverrides={false}
        />
      </section>
      <div className="flex items-center gap-2">
        <span className="num text-label font-normal text-foreground-muted">
          {t("matrix.effective", { count: granted.size })}
          {canEdit && role !== null && role.user_count > 0
            ? ` · ${t("roles.affects", { count: role.user_count })}`
            : null}
        </span>
        {canEdit ? (
          <Button
            className="ml-auto"
            loading={busy}
            disabled={!dirty}
            onClick={() => {
              void save();
            }}
          >
            {t("action.save")}
          </Button>
        ) : null}
      </div>
      {role !== null && access.holds("roles.delete") ? <RoleDangerZone role={role} onDeleted={onDeleted} /> : null}
    </div>
  );
}

export function RoleEditor({ role, onSaved, onDeleted }: RoleEditorProps) {
  const catalog = usePermissionCatalog();
  return (
    <QueryBoundary query={catalog} rows={5}>
      {(entries) => <RoleForm role={role} catalog={entries} onSaved={onSaved} onDeleted={onDeleted} />}
    </QueryBoundary>
  );
}
