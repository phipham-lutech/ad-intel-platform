import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";

import { SelectField } from "../../../components/SelectField";
import { formatDateTime } from "../connections/form-kit";

import { EFFORTS, PROVIDERS, usesAnthropic, withFallbackProvider, withProvider } from "./draft";
import { BudgetField, FieldNote, ModelPicker } from "./RouteControls";

import type { Drafts, Effort, LlmProvider, ModelOption, Purpose, RouteDraft, RouteErrors } from "./draft";

export interface RouteTableState {
  drafts: Drafts | null;
  errors: Partial<Record<Purpose, RouteErrors>>;
  models: readonly ModelOption[];
  disabled: boolean;
  credentialsKnown: boolean;
  connected: ReadonlySet<string>;
  update: (purpose: Purpose, next: RouteDraft) => void;
}

// The table columns stay the same objects for the life of the page, so typing never remounts an input; each cell
// reads the live drafts from here instead.
export const RouteTableContext = createContext<RouteTableState | null>(null);

const useRouteTable = (): RouteTableState => {
  const state = useContext(RouteTableContext);
  if (state === null) throw new Error("RouteTableContext is missing");
  return state;
};

const isProvider = (value: string): value is LlmProvider => PROVIDERS.some((provider) => provider === value);
const isEffort = (value: string): value is Effort => EFFORTS.some((effort) => effort === value);

function useProviderOptions(): (empty: string) => { value: string; label: string }[] {
  const { t } = useTranslation("settingsAi");
  return (empty) => [
    { value: "", label: empty },
    ...PROVIDERS.map((provider) => ({ value: provider, label: t(`providers.${provider}`) })),
  ];
}

function CredentialNote({ provider }: { provider: LlmProvider | "" }) {
  const { t } = useTranslation("settingsAi");
  const { credentialsKnown, connected } = useRouteTable();
  if (provider === "" || !credentialsKnown || connected.has(provider)) return null;
  return <FieldNote tone="warning">{t("noCredential", { provider: t(`providers.${provider}`) })}</FieldNote>;
}

function BuiltIn() {
  const { t } = useTranslation("settingsAi");
  return <span className="text-foreground-muted">{t("table.builtIn")}</span>;
}

interface PurposeCellProps {
  purpose: Purpose;
  updatedAt: string | null;
}

export function PurposeCell({ purpose, updatedAt }: PurposeCellProps) {
  const { t } = useTranslation("settingsAi");
  const hint = t(`purposes.${purpose}.hint`);
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate font-semibold text-foreground">{t(`purposes.${purpose}.name`)}</span>
      <span className="truncate text-label font-normal text-foreground-muted" title={hint}>
        {hint}
      </span>
      <span className="truncate text-label font-normal text-foreground-muted">
        {updatedAt === null ? t("table.never") : t("table.updatedAt", { time: formatDateTime(updatedAt) })}
      </span>
    </div>
  );
}

function ProviderField({ purpose }: { purpose: Purpose }) {
  const { t } = useTranslation("settingsAi");
  const { drafts, models, disabled, update } = useRouteTable();
  const options = useProviderOptions();
  const draft = drafts?.[purpose];
  if (!draft) return null;
  return (
    <div className="flex w-44 flex-col gap-1 whitespace-normal">
      <SelectField
        label={t("table.providerFor", { purpose: t(`purposes.${purpose}.name`) })}
        value={draft.provider}
        disabled={disabled}
        options={options(t("providers.default"))}
        onChange={(value) => {
          update(purpose, withProvider(draft, isProvider(value) ? value : "", models));
        }}
      />
      {draft.provider === "" ? <FieldNote tone="muted">{t("builtInHint")}</FieldNote> : null}
      <CredentialNote provider={draft.provider} />
    </div>
  );
}

function ModelField({ purpose }: { purpose: Purpose }) {
  const { t } = useTranslation("settingsAi");
  const { drafts, errors, models, disabled, update } = useRouteTable();
  const draft = drafts?.[purpose];
  if (!draft) return null;
  if (draft.provider === "") return null;
  const name = t(`purposes.${purpose}.name`);
  return (
    <ModelPicker
      label={t("table.modelFor", { purpose: name })}
      customLabel={t("table.customModelFor", { purpose: name })}
      provider={draft.provider}
      model={draft.model}
      custom={draft.modelCustom}
      models={models}
      disabled={disabled}
      error={errors[purpose]?.model}
      onChange={(model, custom) => {
        update(purpose, { ...draft, model, modelCustom: custom });
      }}
    />
  );
}

// Provider above model, the same order as the fallback next to it.
export function RouteCell({ purpose }: { purpose: Purpose }) {
  return (
    <div className="flex flex-col gap-1.5">
      <ProviderField purpose={purpose} />
      <ModelField purpose={purpose} />
    </div>
  );
}

export function EffortCell({ purpose }: { purpose: Purpose }) {
  const { t } = useTranslation("settingsAi");
  const { drafts, errors, disabled, update } = useRouteTable();
  const draft = drafts?.[purpose];
  if (!draft) return null;
  if (!usesAnthropic(draft)) return <span className="text-foreground-muted">{t("table.notApplicable")}</span>;
  const error = errors[purpose]?.effort;
  return (
    <div className="flex w-24 flex-col gap-1 whitespace-normal">
      <SelectField
        label={t("table.effortFor", { purpose: t(`purposes.${purpose}.name`) })}
        value={draft.effort}
        disabled={disabled}
        options={[
          { value: "", label: t("efforts.default") },
          ...EFFORTS.map((effort) => ({ value: effort, label: t(`efforts.${effort}`) })),
        ]}
        onChange={(value) => {
          update(purpose, { ...draft, effort: isEffort(value) ? value : "" });
        }}
      />
      {error ? <FieldNote tone="error">{t(`errors.${error}`)}</FieldNote> : null}
    </div>
  );
}

export function FallbackCell({ purpose }: { purpose: Purpose }) {
  const { t } = useTranslation("settingsAi");
  const { drafts, errors, models, disabled, update } = useRouteTable();
  const options = useProviderOptions();
  const draft = drafts?.[purpose];
  if (!draft) return null;
  if (draft.provider === "") return <BuiltIn />;
  const name = t(`purposes.${purpose}.name`);
  return (
    <div className="flex w-44 flex-col gap-1 whitespace-normal">
      <SelectField
        label={t("table.fallbackProviderFor", { purpose: name })}
        value={draft.fallbackProvider}
        disabled={disabled}
        options={options(t("providers.none"))}
        onChange={(value) => {
          update(purpose, withFallbackProvider(draft, isProvider(value) ? value : "", models));
        }}
      />
      {draft.fallbackProvider === "" ? null : (
        <ModelPicker
          label={t("table.fallbackModelFor", { purpose: name })}
          customLabel={t("table.customFallbackFor", { purpose: name })}
          provider={draft.fallbackProvider}
          model={draft.fallbackModel}
          custom={draft.fallbackCustom}
          models={models}
          disabled={disabled}
          error={errors[purpose]?.fallback}
          onChange={(model, custom) => {
            update(purpose, { ...draft, fallbackModel: model, fallbackCustom: custom });
          }}
        />
      )}
      <CredentialNote provider={draft.fallbackProvider} />
    </div>
  );
}

export function BudgetCell({ purpose }: { purpose: Purpose }) {
  const { t } = useTranslation("settingsAi");
  const { drafts, errors, disabled, update } = useRouteTable();
  const draft = drafts?.[purpose];
  if (!draft) return null;
  return (
    <BudgetField
      label={t("table.budgetFor", { purpose: t(`purposes.${purpose}.name`) })}
      value={draft.budget}
      disabled={disabled}
      error={errors[purpose]?.budget}
      onChange={(budget) => {
        update(purpose, { ...draft, budget });
      }}
    />
  );
}
