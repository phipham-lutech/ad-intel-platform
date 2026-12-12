import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { CheckboxField, FieldGroup, TextField } from "../access/fields";
import { toggleInSet } from "../access/permissions";
import { useAccessActions } from "../access/queries";
import { useRunAction } from "../access/StepUp";

import type { Schemas } from "../../../api/client";
import type { SubmitEvent } from "react";

type Scope = Schemas["ApiKeyScope"];

export const KEY_SCOPES: readonly Scope[] = ["export_cost"];

interface CreateKeyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (key: Schemas["ApiKeyCreated"]) => void;
}

function CreateKeyForm({ onClose, onCreated }: { onClose: () => void; onCreated: CreateKeyDialogProps["onCreated"] }) {
  const { t } = useTranslation("settingsAccess");
  const actions = useAccessActions();
  const run = useRunAction();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ReadonlySet<string>>(new Set(KEY_SCOPES));
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const nameError = name.trim() === "" ? t("apiKeys.nameError") : undefined;
  const scopeError = scopes.size === 0 ? t("apiKeys.scopeError") : undefined;

  const submit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    setSubmitted(true);
    if (nameError ?? scopeError) return;
    setBusy(true);
    const result = await run(() =>
      actions.createApiKey({ name: name.trim(), scopes: KEY_SCOPES.filter((scope) => scopes.has(scope)) }),
    );
    setBusy(false);
    if (result.ok) {
      onClose();
      onCreated(result.value);
    }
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
        label={t("apiKeys.name")}
        value={name}
        onChange={setName}
        autoFocus
        error={submitted ? nameError : undefined}
      />
      <FieldGroup legend={t("apiKeys.scopes")}>
        {KEY_SCOPES.map((scope) => (
          <CheckboxField
            key={scope}
            label={scope}
            checked={scopes.has(scope)}
            onChange={() => {
              setScopes(toggleInSet(scope, scopes));
            }}
          />
        ))}
        {submitted && scopeError !== undefined ? <p className="text-caption text-destructive">{scopeError}</p> : null}
      </FieldGroup>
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

export function CreateKeyDialog({ open, onOpenChange, onCreated }: CreateKeyDialogProps) {
  const { t } = useTranslation("settingsAccess");
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t("apiKeys.createTitle")}>
      <CreateKeyForm
        onClose={() => {
          onOpenChange(false);
        }}
        onCreated={onCreated}
      />
    </Dialog>
  );
}
