import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../../app/api";
import { Button } from "../../../components/Button";
import { Drawer } from "../../../components/Drawer";
import { useToast } from "../../../components/Toast";

import { useSaveCredential } from "./api";
import { buildSecret, kindsFor, PROVIDER_SPECS, serverFieldError, specFor, validateSecret } from "./credentialSpecs";
import { errorMessage, FormSelect, isCancelled, TextField } from "./form-kit";

import type { Schemas } from "../../../api/client";
import type { CredentialProvider, SecretErrors } from "./credentialSpecs";
import type { StepUpApi } from "./form-kit";

interface CredentialDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing: Schemas["Credential"] | null;
  stepUp: StepUpApi;
}

const LLM_PROVIDERS: ReadonlySet<CredentialProvider> = new Set(["gemini", "openai", "anthropic"]);

const platformCode = (error: unknown): string | null => {
  if (!(error instanceof ApiError)) return null;
  const code = error.params["platform_error_code"];
  return typeof code === "string" || typeof code === "number" ? String(code) : null;
};

export function CredentialDrawer({ open, onOpenChange, existing, stepUp }: CredentialDrawerProps) {
  const { t } = useTranslation("settingsConnections");
  const { t: tc } = useTranslation("settingsCommon");
  const formId = useId();
  const { toast } = useToast();
  const save = useSaveCredential(stepUp);
  const [provider, setProvider] = useState<CredentialProvider>(existing?.provider ?? "meta");
  const [kind, setKind] = useState<string | undefined>(existing?.kind);
  const [label, setLabel] = useState(existing?.label ?? "");
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<SecretErrors>({});
  const [labelError, setLabelError] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);

  const spec = specFor(provider, kind);
  const kinds = kindsFor(provider);
  // AI keys live in the shared pool; only an existing LLM credential can still be replaced here.
  const providerSpecs = existing ? PROVIDER_SPECS : PROVIDER_SPECS.filter((item) => !LLM_PROVIDERS.has(item.provider));

  const submit = (): void => {
    const nextErrors = validateSecret(spec, values);
    const missingLabel = label.trim() === "";
    setErrors(nextErrors);
    setLabelError(missingLabel);
    setSubmitError(null);
    if (missingLabel || Object.keys(nextErrors).length > 0) return;
    save.mutate(
      {
        id: existing?.id ?? null,
        body: { provider, kind: spec.kind, label: label.trim(), secret: buildSecret(spec, values) },
      },
      {
        onSuccess: () => {
          toast({ message: t("form.saved"), kind: "success" });
          onOpenChange(false);
        },
        onError: (error) => {
          if (!isCancelled(error)) setSubmitError(error);
        },
      },
    );
  };

  const code = platformCode(submitError);
  const reason = code ? t(`credentials.reasons.${code}`, { defaultValue: "" }) : "";
  const rejectedField = serverFieldError(submitError);
  const rejected = t("form.errors.rejected");

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={existing ? t("form.replaceTitle") : t("form.addTitle")}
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
          <Button type="submit" form={formId} loading={save.isPending}>
            {t("form.submit")}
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
          label={t("form.provider")}
          value={provider}
          disabled={existing !== null}
          options={providerSpecs.map((item) => ({ value: item.provider, label: t(`providers.${item.provider}`) }))}
          onChange={(next) => {
            setProvider(next as CredentialProvider);
            setKind(undefined);
            setValues({});
            setErrors({});
          }}
        />
        {kinds.length > 1 ? (
          <FormSelect
            label={t("form.kind")}
            value={spec.kind}
            options={kinds.map((item) => ({ value: item, label: t(`form.kinds.${provider}.${item}`) }))}
            onChange={(next) => {
              setKind(next);
              setValues({});
              setErrors({});
            }}
          />
        ) : null}
        <TextField
          label={t("form.label")}
          hint={t("form.labelHint")}
          value={label}
          error={labelError ? t("form.errors.label") : rejectedField === "label" ? rejected : undefined}
          onChange={setLabel}
        />
        <p className="rounded-control bg-surface-muted px-3 py-2 text-label font-normal text-foreground-muted">
          {existing ? t("form.replaceNote") : t("form.secretNote")}
        </p>
        {spec.fields.map((field) => {
          const code = errors[field.key];
          // A provider can name a shared key differently (base_url is the gateway URL for Claude).
          const own = `form.providerFields.${provider}.${field.key}`;
          const label = t(`${own}.label`, { defaultValue: t(`form.fields.${field.key}`) });
          const hint = t(`${own}.hint`, { defaultValue: t(`form.fieldHints.${field.key}`, { defaultValue: "" }) });
          return (
            <TextField
              key={`${provider}-${field.key}`}
              label={label}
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
        {submitError ? (
          <div role="alert" className="rounded-control bg-destructive-soft px-3 py-2 text-table text-destructive">
            <p>{errorMessage(t, submitError)}</p>
            {code && reason ? <p className="mt-1">{reason}</p> : null}
            {code ? <p className="mt-1 font-mono text-caption">{t("credentials.errorCode", { code })}</p> : null}
          </div>
        ) : null}
      </form>
    </Drawer>
  );
}
