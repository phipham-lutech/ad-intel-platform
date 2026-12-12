import { Plus, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Drawer } from "../../../components/Drawer";
import { useToast } from "../../../components/Toast";
import { errorMessage, FormSelect, isCancelled, TextField } from "../connections/form-kit";

import { useCreateNaming } from "./api";
import { ATTRIBUTES, exampleName, hasNamingErrors, toFields, validateNaming } from "./attributes";

import type { Schemas } from "../../../api/client";
import type { StepUpApi } from "../connections/form-kit";
import type { FieldRow, NamingFormErrors } from "./attributes";

interface NamingDrawerProps {
  adAccountId: string;
  base: Schemas["NamingConvention"] | null;
  stepUp: StepUpApi;
  onClose: () => void;
}

const initialRows = (base: Schemas["NamingConvention"] | null): FieldRow[] =>
  (base?.fields ?? []).map((field, index) => ({
    key: index,
    attribute: field.attribute,
    position: String(field.position),
  }));

export function NamingDrawer({ adAccountId, base, stepUp, onClose }: NamingDrawerProps) {
  const { t } = useTranslation("settingsNaming");
  const { t: tc } = useTranslation("settingsCommon");
  const formId = useId();
  const { toast } = useToast();
  const create = useCreateNaming(stepUp.run);
  const [separator, setSeparator] = useState(base?.separator ?? "_");
  const [rows, setRows] = useState<FieldRow[]>(() => initialRows(base));
  const nextKey = useRef(rows.length);
  const [errors, setErrors] = useState<NamingFormErrors | null>(null);
  const [submitError, setSubmitError] = useState<unknown>(null);

  const update = (key: number, patch: Partial<FieldRow>): void => {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const addRow = (): void => {
    const used = new Set(rows.map((row) => row.attribute));
    const attribute = ATTRIBUTES.find((item) => !used.has(item)) ?? ATTRIBUTES[0];
    const position = rows.length === 0 ? 0 : Math.max(...rows.map((row) => Number(row.position) || 0)) + 1;
    setRows((current) => [...current, { key: nextKey.current, attribute, position: String(position) }]);
    nextKey.current += 1;
  };

  const submit = (): void => {
    const next = validateNaming(separator, rows);
    setErrors(next);
    setSubmitError(null);
    if (hasNamingErrors(next)) return;
    create.mutate(
      { ad_account_id: adAccountId, separator, fields: toFields(rows) },
      {
        onSuccess: () => {
          toast({ message: t("form.saved"), kind: "success" });
          onClose();
        },
        onError: (error) => {
          if (!isCancelled(error)) setSubmitError(error);
        },
      },
    );
  };

  const example = exampleName(separator, rows);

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
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TextField
          label={t("form.separator")}
          hint={t("form.separatorHint")}
          value={separator}
          mono
          className="w-32"
          onChange={setSeparator}
          error={errors?.separator ? t("form.errors.separator") : undefined}
        />
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-label text-foreground-muted">{t("form.fields")}</legend>
          {rows.map((row, index) => {
            const code = errors?.rows[row.key];
            return (
              <div key={row.key} className="grid grid-cols-[1fr_96px_auto] items-start gap-2">
                <FormSelect
                  label={`${t("form.attribute")} ${String(index + 1)}`}
                  value={row.attribute}
                  options={ATTRIBUTES.map((value) => ({ value, label: t(`attributes.${value}`) }))}
                  error={code === "duplicateAttribute" ? t("form.errors.duplicateAttribute") : undefined}
                  onChange={(value) => {
                    update(row.key, { attribute: value });
                  }}
                />
                <TextField
                  label={`${t("form.position")} ${String(index + 1)}`}
                  value={row.position}
                  inputMode="numeric"
                  error={
                    code === "position"
                      ? t("form.errors.position")
                      : code === "duplicatePosition"
                        ? t("form.errors.duplicatePosition")
                        : undefined
                  }
                  onChange={(value) => {
                    update(row.key, { position: value });
                  }}
                />
                <Button
                  variant="ghost"
                  iconOnly
                  className="mt-[22px]"
                  aria-label={t("form.removeField", { index: index + 1 })}
                  onClick={() => {
                    setRows((current) => current.filter((item) => item.key !== row.key));
                  }}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </div>
            );
          })}
          {errors?.noFields ? (
            <p role="alert" className="text-caption text-destructive">
              {t("form.errors.noFields")}
            </p>
          ) : null}
          <Button variant="secondary" className="self-start" onClick={addRow}>
            <Plus aria-hidden="true" className="size-4" />
            {t("form.addField")}
          </Button>
        </fieldset>
        {example ? (
          <p className="rounded-control bg-surface-muted px-3 py-2 text-label font-normal text-foreground-muted">
            {t("form.exampleLabel")}: <code className="font-mono text-foreground">{example}</code>
          </p>
        ) : null}
        {submitError ? (
          <p role="alert" className="rounded-control bg-destructive-soft px-3 py-2 text-table text-destructive">
            {errorMessage(t, submitError)}
          </p>
        ) : null}
      </form>
    </Drawer>
  );
}
