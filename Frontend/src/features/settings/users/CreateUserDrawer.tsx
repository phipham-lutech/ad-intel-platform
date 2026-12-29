import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Drawer } from "../../../components/Drawer";
import { Panel } from "../../../components/Panel";
import { TextField } from "../access/fields";
import { PermissionMatrix } from "../access/PermissionMatrix";
import {
  baseFromRoles,
  cellStateFor,
  effectivePermissions,
  overrideCount,
  setOverrides,
  toggleOverride,
} from "../access/permissions";
import { useAccessActions, usePermissionCatalog, useRoles } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";
import { usePermissionLock } from "../access/usePermissionLock";

import { RoleSelect } from "./RoleSelect";

import type { Schemas } from "../../../api/client";
import type { Overrides, PermissionEntry } from "../access/permissions";
import type { SubmitEvent } from "react";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 12;
const NO_OVERRIDES: Overrides = { grant: [], revoke: [] };

interface FormProps {
  roles: readonly Schemas["Role"][];
  catalog: readonly PermissionEntry[];
  onClose: () => void;
}

function CreateUserForm({ roles, catalog, onClose }: FormProps) {
  const { t } = useTranslation("settingsAccess");
  const actions = useAccessActions();
  const run = useRunAction();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [overrides, setDraft] = useState<Overrides>(NO_OVERRIDES);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = baseFromRoles(roles, roleIds);
  const isLocked = usePermissionLock(base);
  const customized = overrideCount(overrides);

  const emailError = EMAIL_PATTERN.test(email.trim()) ? undefined : t("users.create.errorEmail");
  const nameError = name.trim() === "" ? t("users.create.errorName") : undefined;
  const passwordError = password.length >= MIN_PASSWORD ? undefined : t("users.create.errorPassword");
  const roleError = roleIds.length === 0 ? t("users.create.errorRole") : undefined;

  const submit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    setSubmitted(true);
    if (emailError ?? nameError ?? passwordError ?? roleError) return;
    setBusy(true);
    const result = await run(
      () =>
        actions.createUser({
          email: email.trim(),
          display_name: name.trim(),
          role_ids: roleIds,
          initial_password: password,
          overrides,
        }),
      t("users.created"),
    );
    setBusy(false);
    if (result.ok) onClose();
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      className="flex flex-col gap-7"
    >
      <Panel title={t("users.create.account")} headingLevel={3}>
        <div className="grid items-start gap-3.5 md:grid-cols-2">
          <TextField
            label={t("users.create.email")}
            type="email"
            value={email}
            onChange={setEmail}
            autoComplete="off"
            autoFocus
            error={submitted ? emailError : undefined}
          />
          <TextField
            label={t("users.create.displayName")}
            value={name}
            onChange={setName}
            error={submitted ? nameError : undefined}
          />
          <TextField
            label={t("users.create.password")}
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            hint={t("users.create.passwordHint")}
            error={submitted ? passwordError : undefined}
          />
          <RoleSelect
            roles={roles}
            value={roleIds}
            onChange={setRoleIds}
            disabled={busy}
            error={submitted ? roleError : undefined}
          />
        </div>
      </Panel>
      <Panel
        title={t("users.overridesLabel")}
        headingLevel={3}
        actions={
          <Button
            variant="ghost"
            disabled={customized === 0 || busy}
            onClick={() => {
              setDraft(NO_OVERRIDES);
            }}
          >
            {t("users.clearOverrides")}
          </Button>
        }
      >
        {roleIds.length === 0 ? (
          <p className="text-table text-foreground-muted">{t("users.matrixNeedsRole")}</p>
        ) : (
          <div className="flex flex-col gap-3">
            <PermissionMatrix
              catalog={catalog}
              stateOf={(key) => cellStateFor(key, base, overrides)}
              onToggle={(key) => {
                setDraft(toggleOverride(key, base, overrides));
              }}
              onSetFeature={(keys, on) => {
                setDraft(setOverrides(keys, on, base, overrides));
              }}
              isLocked={isLocked}
              disabled={busy}
            />
            <p className="num text-label font-normal text-foreground-muted" aria-live="polite">
              {t("matrix.effective", { count: effectivePermissions(base, overrides).size })} ·{" "}
              {t("users.customized", { count: customized })}
            </p>
          </div>
        )}
      </Panel>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          {t("action.cancel")}
        </Button>
        <Button type="submit" loading={busy}>
          {t("action.create")}
        </Button>
      </div>
    </form>
  );
}

function CreateUserBody({ onClose }: Pick<FormProps, "onClose">) {
  const roles = useRoles();
  const catalog = usePermissionCatalog();
  return (
    <QueryBoundary query={roles} rows={4}>
      {(loadedRoles) => (
        <QueryBoundary query={catalog} rows={4}>
          {(entries) => <CreateUserForm roles={loadedRoles} catalog={entries} onClose={onClose} />}
        </QueryBoundary>
      )}
    </QueryBoundary>
  );
}

interface CreateUserDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateUserDrawer({ open, onOpenChange }: CreateUserDrawerProps) {
  const { t } = useTranslation("settingsAccess");
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={t("users.create.title")} size="wide">
      <CreateUserBody
        onClose={() => {
          onOpenChange(false);
        }}
      />
    </Drawer>
  );
}
