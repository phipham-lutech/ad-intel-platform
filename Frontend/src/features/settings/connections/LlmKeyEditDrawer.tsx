import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Drawer } from "../../../components/Drawer";
import { useToast } from "../../../components/Toast";

import { useUpdateLlmKey } from "./api";
import { serverFieldError } from "./credentialSpecs";
import { errorMessage, TextField } from "./form-kit";
import { checkLimits, LimitFields } from "./LlmKeyDrawer";

import type { Schemas } from "../../../api/client";
import type { LimitErrors, LimitValues } from "./LlmKeyDrawer";

interface LlmKeyEditDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  llmKey: Schemas["LlmKey"];
}

export function LlmKeyEditDrawer({ open, onOpenChange, llmKey }: LlmKeyEditDrawerProps) {
  const { t } = useTranslation("settingsConnections");
  const { t: tc } = useTranslation("settingsCommon");
  const formId = useId();
  const { toast } = useToast();
  const update = useUpdateLlmKey();
  const [label, setLabel] = useState(llmKey.label);
  const [model, setModel] = useState(llmKey.model);
  const [limits, setLimits] = useState<LimitValues>({
    rpm_limit: String(llmKey.rpm_limit),
    tpm_limit: String(llmKey.tpm_limit),
    rpd_limit: String(llmKey.rpd_limit),
  });
  const [labelError, setLabelError] = useState(false);
  const [limitErrors, setLimitErrors] = useState<LimitErrors>({});
  const [submitError, setSubmitError] = useState<unknown>(null);

  const submit = (): void => {
    const missingLabel = label.trim() === "";
    const nextLimitErrors = checkLimits(limits, false);
    setLabelError(missingLabel);
    setLimitErrors(nextLimitErrors);
    setSubmitError(null);
    if (missingLabel || Object.keys(nextLimitErrors).length > 0) return;
    update.mutate(
      {
        id: llmKey.id,
        body: {
          label: label.trim(),
          ...(model.trim() === "" ? {} : { model: model.trim() }),
          rpm_limit: Number(limits.rpm_limit),
          tpm_limit: Number(limits.tpm_limit),
          rpd_limit: Number(limits.rpd_limit),
        },
      },
      {
        onSuccess: () => {
          toast({ message: t("llmKeys.toast.updated"), kind: "success" });
          onOpenChange(false);
        },
        onError: setSubmitError,
      },
    );
  };

  const labelRejected = serverFieldError(submitError) === "label";

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={t("llmKeys.form.editTitle")}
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
          <Button type="submit" form={formId} loading={update.isPending}>
            {t("llmKeys.form.editSubmit")}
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
        <p className="text-table text-foreground-muted">
          {t(`providers.${llmKey.provider}`)} · <span className="font-mono">••••{llmKey.key_last4}</span>
        </p>
        <TextField
          label={t("llmKeys.form.label")}
          hint={t("llmKeys.form.labelHint")}
          value={label}
          error={
            labelError ? t("llmKeys.form.errors.label") : labelRejected ? t("llmKeys.form.errors.rejected") : undefined
          }
          onChange={setLabel}
        />
        <TextField label={t("llmKeys.form.model")} value={model} mono onChange={setModel} />
        <LimitFields
          values={limits}
          errors={limitErrors}
          onChange={(field, next) => {
            setLimits((current) => ({ ...current, [field]: next }));
          }}
        />
        {submitError ? (
          <div role="alert" className="rounded-control bg-destructive-soft px-3 py-2 text-table text-destructive">
            <p>{errorMessage(t, submitError)}</p>
          </div>
        ) : null}
      </form>
    </Drawer>
  );
}
