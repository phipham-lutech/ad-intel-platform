import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { useToast } from "../../../components/Toast";
import { errorMessage, isCancelled, TextField } from "../connections/form-kit";

import { useOverrideFx } from "./api";

import type { StepUpApi } from "../connections/form-kit";

export interface OverrideDraft {
  date: string;
  source: string;
  target: string;
  rate: string;
}

interface OverrideDialogProps {
  draft: OverrideDraft;
  stepUp: StepUpApi;
  onClose: () => void;
}

type FieldErrors = Partial<Record<"date" | "source" | "target" | "rate", true>>;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

const isRealDate = (value: string): boolean => {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const isPositiveDecimal = (value: string): boolean => /^\d+(\.\d+)?$/.test(value) && Number(value) > 0;

export function OverrideDialog({ draft, stepUp, onClose }: OverrideDialogProps) {
  const { t } = useTranslation("settingsFx");
  const { toast } = useToast();
  const override = useOverrideFx(stepUp);
  const [date, setDate] = useState(draft.date);
  const [source, setSource] = useState(draft.source);
  const [target, setTarget] = useState(draft.target);
  const [rate, setRate] = useState(draft.rate);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<unknown>(null);

  const submit = (): void => {
    const next: FieldErrors = {};
    if (!isRealDate(date.trim())) next.date = true;
    if (!CURRENCY_PATTERN.test(source.trim())) next.source = true;
    if (!CURRENCY_PATTERN.test(target.trim())) next.target = true;
    if (!isPositiveDecimal(rate.trim())) next.rate = true;
    setErrors(next);
    setSubmitError(null);
    if (Object.keys(next).length > 0) return;
    override.mutate(
      {
        date: date.trim(),
        body: { source_currency: source.trim(), target_currency: target.trim(), rate: rate.trim() },
      },
      {
        onSuccess: () => {
          toast({ message: t("dialog.saved"), kind: "success" });
          onClose();
        },
        onError: (error) => {
          if (!isCancelled(error)) setSubmitError(error);
        },
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("dialog.title")}
      description={t("dialog.description")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("dialog.cancel")}
          </Button>
          <Button loading={override.isPending} onClick={submit}>
            {t("dialog.submit")}
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TextField
          label={t("dialog.date")}
          placeholder="YYYY-MM-DD"
          value={date}
          mono
          onChange={setDate}
          error={errors.date ? t("dialog.errors.date") : undefined}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={t("dialog.source")}
            value={source}
            mono
            onChange={(value) => {
              setSource(value.toUpperCase());
            }}
            error={errors.source ? t("dialog.errors.currency") : undefined}
          />
          <TextField
            label={t("dialog.target")}
            value={target}
            mono
            onChange={(value) => {
              setTarget(value.toUpperCase());
            }}
            error={errors.target ? t("dialog.errors.currency") : undefined}
          />
        </div>
        <TextField
          label={t("dialog.rate")}
          hint={t("dialog.rateHint", { source: source || "?", target: target || "?" })}
          inputMode="decimal"
          value={rate}
          onChange={setRate}
          error={errors.rate ? t("dialog.errors.rate") : undefined}
        />
        {submitError ? (
          <p role="alert" className="rounded-control bg-destructive-soft px-3 py-2 text-table text-destructive">
            {errorMessage(t, submitError)}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
