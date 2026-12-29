import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../app/permissions";
import { Button } from "../../../components/Button";
import { DangerAction, DangerZone } from "../access/DangerZone";
import { CheckboxField, LabelledSelect, TextField } from "../access/fields";
import { PermissionMatrix } from "../access/PermissionMatrix";
import { sameSet, setInSet, toggleInSet } from "../access/permissions";
import { useAccessActions, usePermissionCatalog } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";
import { usePermissionLock } from "../access/usePermissionLock";

import type { Schemas } from "../../../api/client";

const ASSIGNABLE_LEVELS = ["branch", "leader", "member"] as const;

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
  const [level, setLevel] = useState<Schemas["RoleLevel"]>(role?.level ?? "member");
  const [require2fa, setRequire2fa] = useState(role?.require_2fa ?? false);
  const [granted, setGranted] = useState<ReadonlySet<string>>(new Set(role?.permissions ?? []));
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const isSystemAdminRole = role?.level === "system";
  const canEdit =
    role === null || (access.holds("roles.update") && access.isAdmin && (access.isSystemAdmin || !isSystemAdminRole));
  const canEditContent = canEdit && !isSystemAdminRole;
  const levelFixed = role !== null && (role.is_system || role.user_count > 0);
  const levels = isSystemAdminRole ? (["system"] as const) : ASSIGNABLE_LEVELS;
  const isLocked = usePermissionLock(new Set(role?.permissions ?? []));
  const nameError = name.trim() === "" ? t("roles.nameError") : undefined;
  const dirty =
    role === null ||
    name.trim() !== role.name ||
    level !== role.level ||
    require2fa !== role.require_2fa ||
    !sameSet(granted, new Set(role.permissions));

  const save = async (): Promise<void> => {
    setSubmitted(true);
    if (nameError !== undefined) return;
    setBusy(true);
    const body = { name: name.trim(), level, require_2fa: require2fa, permissions: [...granted] };
    const result = await run(
      () => (role === null ? actions.createRole(body) : actions.updateRole(role.id, body)),
      role === null ? t("roles.created") : t("roles.updated"),
    );
    setBusy(false);
    if (result.ok) onSaved(result.value);
  };

  return (
    <div className="flex flex-col gap-7">
      {access.ready && !canEdit ? (
        <p role="note" className="rounded-control bg-surface-muted px-3 py-2 text-table text-foreground-muted">
          {t("roles.readOnly")}
        </p>
      ) : null}
      {canEdit && isSystemAdminRole ? (
        <p role="note" className="rounded-control bg-surface-muted px-3 py-2 text-table text-foreground-muted">
          {t("roles.systemAdminFixed")}
        </p>
      ) : null}
      <div className="grid items-start gap-3.5 md:grid-cols-[1fr_1fr_auto]">
        <TextField
          label={t("roles.name")}
          value={name}
          onChange={setName}
          error={submitted ? nameError : undefined}
          autoFocus={role === null}
          disabled={!canEditContent}
        />
        <LabelledSelect
          label={t("roles.level")}
          value={level}
          options={levels.map((value) => ({ value, label: t(`roles.levels.${value}`) }))}
          onChange={(value) => {
            setLevel(ASSIGNABLE_LEVELS.find((item) => item === value) ?? level);
          }}
          disabled={!canEditContent || levelFixed}
          hint={canEditContent && levelFixed ? t(role.is_system ? "roles.levelFixed" : "roles.levelInUse") : undefined}
        />
        <CheckboxField
          label={t("roles.requireTwoFactor")}
          checked={require2fa}
          onChange={setRequire2fa}
          disabled={!canEdit}
          className="md:mt-6"
        />
      </div>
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
          readOnly={!canEditContent}
          disabled={busy}
          hasOverrides={false}
        />
      </section>
      <div className="flex flex-wrap items-center gap-2">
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
      {role !== null && access.holds("roles.delete") && access.isAdmin ? (
        <RoleDangerZone role={role} onDeleted={onDeleted} />
      ) : null}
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
