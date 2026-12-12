import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { CheckboxField, FieldGroup, TextField } from "../access/fields";
import { toggleInSet } from "../access/permissions";
import { useAccessActions, useRoles } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";

import type { Schemas } from "../../../api/client";
import type { SubmitEvent } from "react";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 12;

interface CreateUserDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function RoleChoices({
  roles,
  selected,
  onChange,
}: {
  roles: readonly Schemas["Role"][];
  selected: ReadonlySet<string>;
  onChange: (next: ReadonlySet<string>) => void;
}) {
  return (
    <>
      {roles.map((role) => (
        <CheckboxField
          key={role.id}
          label={role.name}
          checked={selected.has(role.id)}
          onChange={() => {
            onChange(toggleInSet(role.id, selected));
          }}
        />
      ))}
    </>
  );
}

function CreateUserForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("settingsAccess");
  const roles = useRoles();
  const actions = useAccessActions();
  const run = useRunAction();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [roleIds, setRoleIds] = useState<ReadonlySet<string>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);

  const emailError = EMAIL_PATTERN.test(email.trim()) ? undefined : t("users.create.errorEmail");
  const nameError = name.trim() === "" ? t("users.create.errorName") : undefined;
  const passwordError = password.length >= MIN_PASSWORD ? undefined : t("users.create.errorPassword");

  const submit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    setSubmitted(true);
    if (emailError ?? nameError ?? passwordError) return;
    setBusy(true);
    const result = await run(
      () =>
        actions.createUser({
          email: email.trim(),
          display_name: name.trim(),
          role_ids: [...roleIds],
          initial_password: password,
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
      className="flex flex-col gap-3.5"
    >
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
      <FieldGroup legend={t("users.create.roles")}>
        <QueryBoundary query={roles} rows={2}>
          {(loaded) => <RoleChoices roles={loaded} selected={roleIds} onChange={setRoleIds} />}
        </QueryBoundary>
      </FieldGroup>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          {t("action.cancel")}
        </Button>
        <Button type="submit" loading={busy} disabled={!roles.isSuccess || roles.isError}>
          {t("action.create")}
        </Button>
      </div>
    </form>
  );
}

export function CreateUserDialog({ open, onOpenChange }: CreateUserDialogProps) {
  const { t } = useTranslation("settingsAccess");
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t("users.create.title")}>
      <CreateUserForm
        onClose={() => {
          onOpenChange(false);
        }}
      />
    </Dialog>
  );
}
