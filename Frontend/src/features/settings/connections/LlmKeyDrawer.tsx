import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Drawer } from "../../../components/Drawer";
import { useToast } from "../../../components/Toast";

import { useCreateLlmKey, useReplaceLlmKeySecret } from "./api";
import { buildSecret, serverFieldError, specFor, validateSecret } from "./credentialSpecs";
import { errorMessage, FormSelect, isCancelled, TextField } from "./form-kit";

import type { Schemas } from "../../../api/client";
import type { SecretErrors } from "./credentialSpecs";
import type { StepUpApi } from "./form-kit";

export type LlmProvider = Schemas["LlmProvider"];

export const LLM_PROVIDERS: readonly LlmProvider[] = ["gemini", "gemini_gateway", "openai", "anthropic"];

const LIMIT_FIELDS = ["rpm_limit", "tpm_limit", "rpd_limit"] as const;
type LimitField = (typeof LIMIT_FIELDS)[number];
const LIMIT_LABEL: Record<LimitField, string> = {
  rpm_limit: "form.rpm",
  tpm_limit: "form.tpm",
  rpd_limit: "form.rpd",
};

export type LimitValues = Record<LimitField, string>;
export type LimitErrors = Partial<Record<LimitField, true>>;

export const EMPTY_LIMITS: LimitValues = { rpm_limit: "", tpm_limit: "", rpd_limit: "" };

const isPositiveInteger = (value: string): boolean => /^[1-9]\d{0,9}$/.test(value);

// An empty limit means "use the provider default"; anything else must be a positive whole number.
export const checkLimits = (values: LimitValues, allowEmpty: boolean): LimitErrors => {
  const errors: LimitErrors = {};
  for (const field of LIMIT_FIELDS) {
    const raw = values[field].trim();
    if (raw === "" ? !allowEmpty : !isPositiveInteger(raw)) errors[field] = true;
  }
  return errors;
};

export const limitsPayload = (values: LimitValues): Partial<Record<LimitField, number>> => {
  const payload: Partial<Record<LimitField, number>> = {};
  for (const field of LIMIT_FIELDS) {
    const raw = values[field].trim();
    if (raw !== "") payload[field] = Number(raw);
  }
  return payload;
};

interface LimitFieldsProps {
  values: LimitValues;
  errors: LimitErrors;
  onChange: (field: LimitField, value: string) => void;
}

export function LimitFields({ values, errors, onChange }: LimitFieldsProps) {
  const { t } = useTranslation("settingsConnections");
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {LIMIT_FIELDS.map((field) => (
        <TextField
          key={field}
          label={t(`llmKeys.${LIMIT_LABEL[field]}`)}
          value={values[field]}
          inputMode="numeric"
          mono
          error={errors[field] ? t("llmKeys.form.errors.limit") : undefined}
          onChange={(next) => {
            onChange(field, next);
          }}
        />
      ))}
    </div>
  );
}

interface LlmKeyDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // A key to replace the secret of; null adds a new key
  existing: Schemas["LlmKey"] | null;
  stepUp: StepUpApi;
}

export function LlmKeyDrawer({ open, onOpenChange, existing, stepUp }: LlmKeyDrawerProps) {
  const { t } = useTranslation("settingsConnections");
  const { t: tc } = useTranslation("settingsCommon");
  const formId = useId();
  const { toast } = useToast();
  const create = useCreateLlmKey(stepUp);
  const replace = useReplaceLlmKeySecret(stepUp);
  const [provider, setProvider] = useState<LlmProvider>(existing?.provider ?? "gemini");
  const [label, setLabel] = useState("");
  const [model, setModel] = useState("");
  const [limits, setLimits] = useState<LimitValues>(EMPTY_LIMITS);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<SecretErrors>({});
  const [limitErrors, setLimitErrors] = useState<LimitErrors>({});
  const [labelError, setLabelError] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);

  const spec = specFor(provider);
  const pending = create.isPending || replace.isPending;

  const onDone = (message: string): void => {
    toast({ message, kind: "success" });
    onOpenChange(false);
  };
  const onFailed = (error: unknown): void => {
    if (!isCancelled(error)) setSubmitError(error);
  };

  const submit = (): void => {
    const nextErrors = validateSecret(spec, values);
    const missingLabel = existing === null && label.trim() === "";
    const nextLimitErrors = existing === null ? checkLimits(limits, true) : {};
    setErrors(nextErrors);
    setLabelError(missingLabel);
    setLimitErrors(nextLimitErrors);
    setSubmitError(null);
    if (missingLabel || Object.keys(nextErrors).length > 0 || Object.keys(nextLimitErrors).length > 0) return;
    const secret = buildSecret(spec, values);
    if (existing !== null) {
      replace.mutate(
        { id: existing.id, secret },
        {
          onSuccess: () => {
            onDone(t("llmKeys.toast.secretReplaced"));
          },
          onError: onFailed,
        },
      );
      return;
    }
    create.mutate(
      {
        provider,
        label: label.trim(),
        secret,
        ...(model.trim() === "" ? {} : { model: model.trim() }),
        ...limitsPayload(limits),
      },
      {
        onSuccess: () => {
          onDone(t("llmKeys.toast.created"));
        },
        onError: onFailed,
      },
    );
  };

  const rejectedField = serverFieldError(submitError);
  const rejected = t("llmKeys.form.errors.rejected");

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={existing ? t("llmKeys.form.replaceTitle") : t("llmKeys.form.addTitle")}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {tc("actions.cancel")}
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {existing ? t("llmKeys.form.replaceSubmit") : t("llmKeys.form.submit")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <FormSelect
          label={t("llmKeys.form.provider")}
          value={provider}
          disabled={existing !== null}
          options={LLM_PROVIDERS.map((item) => ({ value: item, label: t(`providers.${item}`) }))}
          onChange={(next) => {
            setProvider(next as LlmProvider);
            setValues({});
            setErrors({});
          }}
        />
        {existing === null ? (
          <>
            <TextField
              label={t("llmKeys.form.label")}
              hint={t("llmKeys.form.labelHint")}
              value={label}
              error={labelError ? t("llmKeys.form.errors.label") : rejectedField === "label" ? rejected : undefined}
              onChange={setLabel}
            />
            <TextField
              label={t("llmKeys.form.model")}
              hint={t("llmKeys.form.modelHint")}
              value={model}
              mono
              onChange={setModel}
            />
          </>
        ) : (
          <p className="text-table text-foreground">{existing.label}</p>
        )}
        <p className="rounded-control bg-surface-muted px-3 py-2 text-label font-normal text-foreground-muted">
          {existing ? t("llmKeys.form.replaceNote") : t("llmKeys.form.secretNote")}
        </p>
        {spec.fields.map((field) => {
          const code = errors[field.key];
          const own = `form.providerFields.${provider}.${field.key}`;
          const fieldLabel = t(own + ".label", { defaultValue: t(`form.fields.${field.key}`) });
          const hint = t(own + ".hint", { defaultValue: t(`form.fieldHints.${field.key}`, { defaultValue: "" }) });
          return (
            <TextField
              key={`${provider}-${field.key}`}
              label={fieldLabel}
              value={values[field.key] ?? ""}
              type={field.plain || field.multiline ? "text" : "password"}
              multiline={field.multiline === true}
              mono={field.mono === true}
              autoComplete="off"
              hint={hint || undefined}
              error={code ? t(`form.errors.${code}`) : rejectedField === field.key ? rejected : undefined}
              onChange={(next) => {
                setValues((current) => ({ ...current, [field.key]: next }));
              }}
            />
          );
        })}
        {existing === null ? (
          <details
            open={Object.keys(limitErrors).length > 0 || undefined}
            className="rounded-control border border-border px-3 py-2"
          >
            <summary className="cursor-pointer text-label text-foreground-muted">{t("llmKeys.form.advanced")}</summary>
            <div className="mt-3 flex flex-col gap-3">
              <p className="text-caption text-foreground-muted">{t("llmKeys.form.advancedHint")}</p>
              <LimitFields
                values={limits}
                errors={limitErrors}
                onChange={(field, next) => {
                  setLimits((current) => ({ ...current, [field]: next }));
                }}
              />
            </div>
          </details>
        ) : null}
        {submitError ? (
          <div role="alert" className="rounded-control bg-destructive-soft px-3 py-2 text-table text-destructive">
            <p>{errorMessage(t, submitError)}</p>
          </div>
        ) : null}
      </form>
    </Drawer>
  );
}
