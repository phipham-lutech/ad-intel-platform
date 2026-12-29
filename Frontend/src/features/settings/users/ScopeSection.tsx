import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useApps } from "../../../app/api";
import { useAccess } from "../../../app/permissions";
import { Button } from "../../../components/Button";
import { Panel } from "../../../components/Panel";
import { ChipCheckbox, FieldGroup } from "../access/fields";
import { sameSet, toggleInSet } from "../access/permissions";
import { useAccessActions } from "../access/queries";
import { useRunAction } from "../access/StepUp";

import type { Schemas } from "../../../api/client";

interface ScopeSectionProps {
  user: Schemas["User"];
  canEdit: boolean;
  onUserChange: (user: Schemas["User"]) => void;
}

export function ScopeSection({ user, canEdit, onUserChange }: ScopeSectionProps) {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const apps = useApps();
  const actions = useAccessActions();
  const run = useRunAction();
  const [all, setAll] = useState(user.app_scope.all);
  const [appIds, setAppIds] = useState<ReadonlySet<string>>(new Set(user.app_scope.app_ids));
  const [busy, setBusy] = useState(false);
  const dirty = all !== user.app_scope.all || (!all && !sameSet(appIds, new Set(user.app_scope.app_ids)));
  const mayGiveAll = access.isSystemAdmin || access.allApps || user.app_scope.all;

  const save = async (): Promise<void> => {
    setBusy(true);
    const result = await run(
      () => actions.updateAppScope(user.id, { all, app_ids: all ? [] : [...appIds] }),
      t("users.updated"),
    );
    setBusy(false);
    if (result.ok) onUserChange({ ...user, app_scope: { all: result.value.all, app_ids: result.value.app_ids } });
  };

  return (
    <Panel title={t("users.scopeLabel")} headingLevel={3}>
      <div className="flex flex-col gap-3">
        <div role="radiogroup" aria-label={t("users.scopeLabel")} className="flex flex-wrap gap-x-5">
          {[true, false].map((value) => (
            <label
              key={String(value)}
              className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-table has-disabled:cursor-not-allowed has-disabled:opacity-60"
            >
              <input
                type="radio"
                name={`scope-${user.id}`}
                checked={all === value}
                disabled={!canEdit || (value && !mayGiveAll)}
                onChange={() => {
                  setAll(value);
                }}
                className="size-4 accent-primary"
              />
              {value ? t("users.scopeModeAll") : t("users.scopeModeSelected")}
            </label>
          ))}
        </div>
        {all ? null : (
          <FieldGroup legend={t("users.appsLabel")}>
            {apps.data === undefined || apps.data.length === 0 ? (
              <p className="text-table text-foreground-muted">{t("users.appsEmpty")}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {apps.data.map((app) => (
                  <ChipCheckbox
                    key={app.id}
                    label={app.name}
                    checked={appIds.has(app.id)}
                    disabled={!canEdit}
                    onChange={() => {
                      setAppIds(toggleInSet(app.id, appIds));
                    }}
                  />
                ))}
              </div>
            )}
          </FieldGroup>
        )}
        {canEdit ? (
          <div className="flex justify-end">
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
        ) : null}
      </div>
    </Panel>
  );
}
