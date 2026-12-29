import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { PermissionMatrix } from "../access/PermissionMatrix";
import {
  baseFromRoles,
  cellStateFor,
  changedOverrideCount,
  effectivePermissions,
  overrideCount,
  sameOverrides,
  setOverrides,
  toggleOverride,
} from "../access/permissions";
import { useAccessActions, usePermissionCatalog, useUserOverrides } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";
import { usePermissionLock } from "../access/usePermissionLock";

import type { Schemas } from "../../../api/client";
import type { Overrides } from "../access/permissions";

interface FormProps {
  user: Schemas["User"];
  base: ReadonlySet<string>;
  previewRole: string | null;
  canEdit: boolean;
  saved: Schemas["UserOverrides"];
  catalog: readonly Schemas["PermissionEntry"][];
}

function OverridesForm({ user, base, previewRole, canEdit, saved, catalog }: FormProps) {
  const { t } = useTranslation("settingsAccess");
  const actions = useAccessActions();
  const run = useRunAction();
  const savedOverrides: Overrides = { grant: saved.grant, revoke: saved.revoke };
  const [draft, setDraft] = useState<Overrides>(savedOverrides);
  const [busy, setBusy] = useState(false);
  const isLocked = usePermissionLock(effectivePermissions(base, savedOverrides));
  const kept = overrideCount(draft);
  const dirty = !sameOverrides(draft, savedOverrides);
  const changes = changedOverrideCount(draft, savedOverrides);

  const save = async (): Promise<void> => {
    setBusy(true);
    const result = await run(
      () => actions.updateOverrides(user.id, { grant: draft.grant, revoke: draft.revoke }),
      t("users.updated"),
    );
    setBusy(false);
    if (result.ok) setDraft({ grant: result.value.grant, revoke: result.value.revoke });
  };

  return (
    <div className="flex flex-col gap-3">
      {previewRole === null ? null : (
        <p role="status" className="text-table text-foreground-muted">
          {t("users.previewRole", { name: previewRole })}
          {kept === 0 ? null : ` ${t("users.keptOverrides", { count: kept })}`}
        </p>
      )}
      <PermissionMatrix
        catalog={catalog}
        stateOf={(key) => cellStateFor(key, base, draft)}
        onToggle={(key) => {
          setDraft(toggleOverride(key, base, draft));
        }}
        onSetFeature={(keys, on) => {
          setDraft(setOverrides(keys, on, base, draft));
        }}
        isLocked={isLocked}
        readOnly={!canEdit || previewRole !== null}
        disabled={busy}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="num text-label font-normal text-foreground-muted">
          {t("matrix.effective", { count: effectivePermissions(base, draft).size })} ·{" "}
          {t("users.customized", { count: kept })}
          {changes === 0 ? null : ` · ${t("action.changes", { count: changes })}`}
        </span>
        {canEdit ? (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button
              variant="ghost"
              disabled={kept === 0 || busy || previewRole !== null}
              onClick={() => {
                setDraft({ grant: [], revoke: [] });
              }}
            >
              {t("users.clearOverrides")}
            </Button>
            <Button
              variant="ghost"
              disabled={!dirty || busy}
              onClick={() => {
                setDraft(savedOverrides);
              }}
            >
              {t("action.reset")}
            </Button>
            <Button
              loading={busy}
              disabled={!dirty || previewRole !== null}
              onClick={() => {
                void save();
              }}
            >
              {t("action.save")}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

interface PanelProps {
  user: Schemas["User"];
  roles: readonly Schemas["Role"][];
  roleIds: readonly string[];
  roleSaved: boolean;
  canEdit: boolean;
}

export function OverridesPanel({ user, roles, roleIds, roleSaved, canEdit }: PanelProps) {
  const catalog = usePermissionCatalog();
  const overrides = useUserOverrides(user.id);
  const base = baseFromRoles(roles, roleIds);
  const names = roles.filter((role) => roleIds.includes(role.id)).map((role) => role.name);
  const previewRole = roleSaved ? null : names.join(", ");
  return (
    <QueryBoundary query={catalog} rows={4}>
      {(entries) => (
        <QueryBoundary query={overrides} rows={2}>
          {(saved) => (
            <OverridesForm
              user={user}
              base={base}
              previewRole={previewRole}
              canEdit={canEdit}
              saved={saved}
              catalog={entries}
            />
          )}
        </QueryBoundary>
      )}
    </QueryBoundary>
  );
}
