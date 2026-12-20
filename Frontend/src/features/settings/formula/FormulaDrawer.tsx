import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Drawer } from "../../../components/Drawer";
import { useToast } from "../../../components/Toast";
import { useAllApps } from "../apps/api";
import { errorMessage, FormSelect, isCancelled, TextField } from "../connections/form-kit";

import { useCreateFormula } from "./api";
import { buildFormulaBody, THRESHOLD_KEYS, validateFormula, WEIGHT_KEYS, weightSum } from "./formulaForm";

import type { Schemas } from "../../../api/client";
import type { StepUpApi } from "../connections/form-kit";
import type { FormulaFormErrors, FormulaFormValues, ThresholdKey, WeightKey } from "./formulaForm";

interface FormulaDrawerProps {
  initial: FormulaFormValues;
  initialScope: { appId: string | null; os: Schemas["Os"] | null };
  stepUp: StepUpApi;
  onClose: () => void;
}

const NONE = "";
const ALL = "all";

export function FormulaDrawer({ initial, initialScope, stepUp, onClose }: FormulaDrawerProps) {
  const { t } = useTranslation("settingsFormula");
  const { t: tc } = useTranslation("settingsCommon");
  const formId = useId();
  const { toast } = useToast();
  const apps = useAllApps();
  const create = useCreateFormula(stepUp);
  const [values, setValues] = useState<FormulaFormValues>(initial);
  const [appId, setAppId] = useState(initialScope.appId ?? (initialScope.os === null ? NONE : ALL));
  const [defaultOs, setDefaultOs] = useState<string>(initialScope.os ?? NONE);
  const [appError, setAppError] = useState(false);
  const [osError, setOsError] = useState(false);
  const [errors, setErrors] = useState<FormulaFormErrors>({});
  const [submitError, setSubmitError] = useState<unknown>(null);

  const set = (key: WeightKey | ThresholdKey, value: string): void => {
    setValues((current) => ({ ...current, [key]: value }));
  };

  const selectedApp = (apps.data ?? []).find((app) => app.id === appId);
  const isDefault = appId === ALL;
  const scopeOs: Schemas["Os"] | null = isDefault
    ? defaultOs === "android" || defaultOs === "ios"
      ? defaultOs
      : null
    : (selectedApp?.os ?? null);

  const submit = (): void => {
    const next = validateFormula(values);
    setErrors(next);
    setSubmitError(null);
    const missingApp = !isDefault && selectedApp === undefined;
    setAppError(missingApp);
    setOsError(scopeOs === null);
    if (missingApp || scopeOs === null || Object.keys(next).length > 0) return;
    const body = buildFormulaBody({ appId: isDefault ? null : (selectedApp?.id ?? null), os: scopeOs }, values);
    create.mutate(body, {
      onSuccess: () => {
        toast({ message: t("form.saved"), kind: "success" });
        onClose();
      },
      onError: (error) => {
        if (!isCancelled(error)) setSubmitError(error);
      },
    });
  };

  const sum = weightSum(values);

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("form.title")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc("actions.cancel")}
          </Button>
          <Button type="submit" form={formId} loading={create.isPending}>
            {t("form.submit")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset className="grid grid-cols-2 gap-3">
          <legend className="mb-2 text-label text-foreground-muted">{t("form.scope")}</legend>
          <FormSelect
            label={t("form.app")}
            value={appId}
            options={[
              { value: NONE, label: t("form.appPlaceholder") },
              { value: ALL, label: t("form.allApps") },
              ...(apps.data ?? []).map((app) => ({ value: app.id, label: app.name })),
            ]}
            hint={isDefault ? t("form.allAppsHint") : undefined}
            error={appError ? t("form.errors.appRequired") : undefined}
            onChange={(value) => {
              setAppId(value);
              setAppError(false);
            }}
          />
          <FormSelect
            label={t("form.os")}
            value={scopeOs ?? NONE}
            hint={isDefault ? undefined : t("form.osHint")}
            error={osError && scopeOs === null ? t("form.errors.osRequired") : undefined}
            disabled={!isDefault}
            options={[
              { value: NONE, label: isDefault ? t("form.osChoose") : t("form.osPlaceholder") },
              { value: "android", label: tc("os.android") },
              { value: "ios", label: tc("os.ios") },
            ]}
            onChange={(value) => {
              setDefaultOs(value);
              setOsError(false);
            }}
          />
        </fieldset>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-label text-foreground-muted">{t("form.weightsTitle")}</legend>
          <div className="grid grid-cols-2 gap-3">
            {WEIGHT_KEYS.map((key) => (
              <TextField
                key={key}
                label={t(`form.weights.${key}`)}
                inputMode="decimal"
                value={values[key]}
                error={errors[key] ? t(`form.errors.${errors[key]}`) : undefined}
                onChange={(value) => {
                  set(key, value);
                }}
              />
            ))}
          </div>
          <p
            role={errors.weightSum ? "alert" : undefined}
            className={errors.weightSum ? "text-caption text-destructive" : "text-caption text-foreground-muted"}
          >
            {errors.weightSum ? t("form.errors.weightSum", { sum: errors.weightSum }) : t("form.weightsHint")} ·{" "}
            {t("form.weightsSum", { sum })}
          </p>
        </fieldset>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-label text-foreground-muted">{t("form.thresholdsTitle")}</legend>
          <div className="grid grid-cols-2 gap-3">
            {THRESHOLD_KEYS.map((key) => (
              <TextField
                key={key}
                label={t(`form.thresholds.${key}`)}
                inputMode="decimal"
                value={values[key]}
                error={errors[key] ? t(`form.errors.${errors[key]}`) : undefined}
                onChange={(value) => {
                  set(key, value);
                }}
              />
            ))}
          </div>
        </fieldset>
        {submitError ? (
          <p role="alert" className="rounded-control bg-destructive-soft px-3 py-2 text-table text-destructive">
            {errorMessage(t, submitError)}
          </p>
        ) : null}
      </form>
    </Drawer>
  );
}
