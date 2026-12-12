import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { CheckboxField, TextField } from "../access/fields";
import { PermissionMatrix } from "../access/PermissionMatrix";
import { sameSet, toggleInSet } from "../access/permissions";
import { useAccessActions, usePermissionCatalog } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";

import type { Schemas } from "../../../api/client";

interface RoleEditorProps {
  role: Schemas["Role"] | null;
  onSaved: (role: Schemas["Role"]) => void;
}

function RoleForm({ role, catalog, onSaved }: RoleEditorProps & { catalog: readonly Schemas["PermissionEntry"][] }) {
  const { t } = useTranslation("settingsAccess");
  const actions = useAccessActions();
  const run = useRunAction();
  const [name, setName] = useState(role?.name ?? "");
  const [require2fa, setRequire2fa] = useState(role?.require_2fa ?? false);
  const [granted, setGranted] = useState<ReadonlySet<string>>(new Set(role?.permissions ?? []));
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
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
      <TextField
        label={t("roles.name")}
        value={name}
        onChange={setName}
        error={submitted ? nameError : undefined}
        autoFocus={role === null}
      />
      <CheckboxField label={t("roles.requireTwoFactor")} checked={require2fa} onChange={setRequire2fa} />
      <section aria-label={t("roles.editorTitle")}>
        <PermissionMatrix
          catalog={catalog}
          stateOf={(key) => (granted.has(key) ? "on" : "off")}
          onToggle={(key) => {
            setGranted(toggleInSet(key, granted));
          }}
          disabled={busy}
        />
      </section>
      <div className="flex items-center gap-2">
        <span className="num text-label font-normal text-foreground-muted">
          {t("matrix.effective", { count: granted.size })}
        </span>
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
      </div>
    </div>
  );
}

export function RoleEditor({ role, onSaved }: RoleEditorProps) {
  const catalog = usePermissionCatalog();
  return (
    <QueryBoundary query={catalog} rows={5}>
      {(entries) => <RoleForm role={role} catalog={entries} onSaved={onSaved} />}
    </QueryBoundary>
  );
}
