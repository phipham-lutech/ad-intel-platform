import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Panel } from "../../../components/Panel";
import { CheckboxField, TextField } from "../access/fields";
import { useAccessActions, useRoles, useSecuritySettings } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";

import type { Schemas } from "../../../api/client";

type Settings = Schemas["SecuritySettings"];
type NumericKey = "session_idle_minutes" | "lockout_attempts" | "lockout_minutes";

const NUMERIC_FIELDS: readonly { key: NumericKey; labelKey: string }[] = [
  { key: "session_idle_minutes", labelKey: "security.sessionIdle" },
  { key: "lockout_attempts", labelKey: "security.lockoutAttempts" },
  { key: "lockout_minutes", labelKey: "security.lockoutMinutes" },
];

const parsePositive = (raw: string): number | null => {
  if (!/^[0-9]+$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 ? value : null;
};

function SecurityForm({ saved }: { saved: Settings }) {
  const { t } = useTranslation("settingsAccess");
  const actions = useAccessActions();
  const run = useRunAction();
  const roles = useRoles();
  const [require2faAll, setRequire2faAll] = useState(saved.require_2fa_all);
  const [raw, setRaw] = useState<Record<NumericKey, string>>({
    session_idle_minutes: String(saved.session_idle_minutes),
    lockout_attempts: String(saved.lockout_attempts),
    lockout_minutes: String(saved.lockout_minutes),
  });
  const [busy, setBusy] = useState(false);

  const parsed = {
    session_idle_minutes: parsePositive(raw.session_idle_minutes),
    lockout_attempts: parsePositive(raw.lockout_attempts),
    lockout_minutes: parsePositive(raw.lockout_minutes),
  };
  const valid = Object.values(parsed).every((value) => value !== null);
  const dirty = require2faAll !== saved.require_2fa_all || NUMERIC_FIELDS.some(({ key }) => parsed[key] !== saved[key]);

  const save = async (): Promise<void> => {
    const { session_idle_minutes: idle, lockout_attempts: attempts, lockout_minutes: minutes } = parsed;
    if (idle === null || attempts === null || minutes === null) return;
    setBusy(true);
    await run(
      () =>
        actions.updateSecurity({
          require_2fa_all: require2faAll,
          session_idle_minutes: idle,
          lockout_attempts: attempts,
          lockout_minutes: minutes,
        }),
      t("security.saved"),
    );
    setBusy(false);
  };

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <CheckboxField label={t("security.require2faAll")} checked={require2faAll} onChange={setRequire2faAll} />
      <div className="grid gap-3.5 sm:grid-cols-3">
        {NUMERIC_FIELDS.map(({ key, labelKey }) => (
          <TextField
            key={key}
            label={t(labelKey)}
            inputMode="numeric"
            numeric
            value={raw[key]}
            onChange={(value) => {
              setRaw({ ...raw, [key]: value });
            }}
            error={parsed[key] === null ? t("security.fieldError") : undefined}
          />
        ))}
      </div>
      <div className="text-table text-foreground-muted">
        <span className="text-label">{t("security.rolesRequire2fa")}: </span>
        <QueryBoundary query={roles} rows={1}>
          {(loaded) => {
            const names = loaded.filter((role) => role.require_2fa).map((role) => role.name);
            return names.length === 0 ? t("security.rolesNone") : names.join(", ");
          }}
        </QueryBoundary>
      </div>
      <div className="flex justify-end">
        <Button
          loading={busy}
          disabled={!dirty || !valid}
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

export function SecurityPage() {
  const { t } = useTranslation("settingsAccess");
  const settings = useSecuritySettings();
  return (
    <Panel title={t("security.title")}>
      <QueryBoundary query={settings} rows={3}>
        {(saved) => <SecurityForm saved={saved} />}
      </QueryBoundary>
    </Panel>
  );
}
