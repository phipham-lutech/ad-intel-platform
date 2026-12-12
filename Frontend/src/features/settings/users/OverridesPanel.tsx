import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { PermissionMatrix } from "../access/PermissionMatrix";
import {
  baseFromRoles,
  cellStateFor,
  changedOverrideCount,
  effectivePermissions,
  sameOverrides,
  toggleOverride,
} from "../access/permissions";
import { useAccessActions, usePermissionCatalog, useUserOverrides } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";

import type { Schemas } from "../../../api/client";
import type { Overrides } from "../access/permissions";

interface FormProps {
  user: Schemas["User"];
  base: ReadonlySet<string>;
  saved: Schemas["UserOverrides"];
  catalog: readonly Schemas["PermissionEntry"][];
}

function OverridesForm({ user, base, saved, catalog }: FormProps) {
  const { t } = useTranslation("settingsAccess");
  const actions = useAccessActions();
  const run = useRunAction();
  const savedOverrides: Overrides = { grant: saved.grant, revoke: saved.revoke };
  const [draft, setDraft] = useState<Overrides>(savedOverrides);
  const [busy, setBusy] = useState(false);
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
      <PermissionMatrix
        catalog={catalog}
        stateOf={(key) => cellStateFor(key, base, draft)}
        onToggle={(key) => {
          setDraft(toggleOverride(key, base, draft));
        }}
        disabled={busy}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="num text-label font-normal text-foreground-muted">
          {t("matrix.effective", { count: effectivePermissions(base, draft).size })} ·{" "}
          {t("action.changes", { count: changes })}
        </span>
        <div className="ml-auto flex gap-2">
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
            disabled={!dirty}
            onClick={() => {
              void save();
            }}
          >
            {t("action.save")}
          </Button>
        </div>
      </div>
    </div>
  );
}

interface PanelProps {
  user: Schemas["User"];
  roles: readonly Schemas["Role"][];
}

export function OverridesPanel({ user, roles }: PanelProps) {
  const catalog = usePermissionCatalog();
  const overrides = useUserOverrides(user.id);
  const base = baseFromRoles(roles, user.role_ids);
  return (
    <QueryBoundary query={catalog} rows={4}>
      {(entries) => (
        <QueryBoundary query={overrides} rows={2}>
          {(saved) => <OverridesForm user={user} base={base} saved={saved} catalog={entries} />}
        </QueryBoundary>
      )}
    </QueryBoundary>
  );
}
