import { Clock, Lock, LogIn, ShieldCheck, UserLock } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { useAccessActions, useRoles, useSecuritySettings } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";
import { SettingsPane, Switch } from "../connections/form-kit";

import { NumberSetting } from "./NumberSetting";
import { SettingRow } from "./SettingRow";

import type { Schemas } from "../../../api/client";
import type { LucideIcon } from "lucide-react";

type Settings = Schemas["SecuritySettings"];
type NumericKey = "session_idle_minutes" | "lockout_attempts" | "lockout_minutes";

const NUMERIC_FIELDS: readonly { key: NumericKey; labelKey: string; hintKey: string; icon: LucideIcon }[] = [
  { key: "session_idle_minutes", labelKey: "security.sessionIdle", hintKey: "security.sessionIdleHint", icon: Clock },
  {
    key: "lockout_attempts",
    labelKey: "security.lockoutAttempts",
    hintKey: "security.lockoutAttemptsHint",
    icon: LogIn,
  },
  { key: "lockout_minutes", labelKey: "security.lockoutMinutes", hintKey: "security.lockoutMinutesHint", icon: Lock },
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
  const switchId = useId();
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
    <div className="flex flex-col gap-4">
      <ul className="divide-y divide-border">
        <SettingRow
          icon={ShieldCheck}
          title={
            <label htmlFor={switchId} className="cursor-pointer">
              {t("security.require2faAll")}
            </label>
          }
          hint={t("security.require2faAllHint")}
          hintId={`${switchId}-hint`}
        >
          <Switch id={switchId} describedBy={`${switchId}-hint`} checked={require2faAll} onChange={setRequire2faAll} />
        </SettingRow>
        <SettingRow
          icon={UserLock}
          title={t("security.rolesRequire2fa")}
          hint={
            <QueryBoundary query={roles} rows={1}>
              {(loaded) => {
                const names = loaded.filter((role) => role.require_2fa).map((role) => role.name);
                return names.length === 0 ? t("security.rolesNone") : names.join(", ");
              }}
            </QueryBoundary>
          }
        />
        {NUMERIC_FIELDS.map(({ key, labelKey, hintKey, icon }) => (
          <NumberSetting
            key={key}
            icon={icon}
            label={t(labelKey)}
            hint={t(hintKey)}
            value={raw[key]}
            onChange={(value) => {
              setRaw({ ...raw, [key]: value });
            }}
            error={parsed[key] === null ? t("security.fieldError") : undefined}
          />
        ))}
      </ul>
      <div className="flex justify-end border-t border-border pt-4">
        <Button
          className="max-sm:w-full"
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
  const settings = useSecuritySettings();
  return (
    <SettingsPane section="security">
      <QueryBoundary query={settings} rows={3}>
        {(saved) => <SecurityForm saved={saved} />}
      </QueryBoundary>
    </SettingsPane>
  );
}
