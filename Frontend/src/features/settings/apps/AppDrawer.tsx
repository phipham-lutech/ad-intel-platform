import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Drawer } from "../../../components/Drawer";
import { useToast } from "../../../components/Toast";
import { errorMessage, FormSelect, TextField } from "../connections/form-kit";

import { useSaveApp } from "./api";

import type { Schemas } from "../../../api/client";

interface AppDrawerProps {
  existing: Schemas["App"] | null;
  onClose: () => void;
}

const MONETIZATIONS: readonly Schemas["Monetization"][] = ["iaa", "iap", "sub", "hybrid"];
const COHORT_AGES: readonly Schemas["CohortAge"][] = ["d0", "d1", "d3", "d7", "d14", "d30"];
const STORE_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

const pick = <T extends string>(values: readonly T[], raw: string, fallback: T): T =>
  values.find((value) => value === raw) ?? fallback;

export function AppDrawer({ existing, onClose }: AppDrawerProps) {
  const { t } = useTranslation("settingsApps");
  const { t: tc } = useTranslation("settingsCommon");
  const formId = useId();
  const { toast } = useToast();
  const save = useSaveApp();
  const [name, setName] = useState(existing?.name ?? "");
  const [storeId, setStoreId] = useState(existing?.store_id ?? "");
  const [os, setOs] = useState<Schemas["Os"]>(existing?.os ?? "android");
  const [monetization, setMonetization] = useState<Schemas["Monetization"]>(existing?.monetization ?? "iaa");
  const [cohortAge, setCohortAge] = useState<Schemas["CohortAge"]>(existing?.cohort_primary_age ?? "d7");
  const [invalid, setInvalid] = useState<{ name: boolean; storeId: boolean }>({ name: false, storeId: false });

  const submit = (): void => {
    const next = { name: name.trim() === "", storeId: !STORE_ID_PATTERN.test(storeId.trim()) };
    setInvalid(next);
    if (next.name || next.storeId) return;
    save.mutate(
      {
        id: existing?.id ?? null,
        body: {
          name: name.trim(),
          store_id: storeId.trim(),
          os,
          monetization,
          cohort_primary_age: cohortAge,
        },
      },
      {
        onSuccess: () => {
          toast({ message: t("form.saved"), kind: "success" });
          onClose();
        },
      },
    );
  };

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={existing ? t("form.editTitle") : t("form.addTitle")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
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
        <TextField
          label={t("form.name")}
          value={name}
          onChange={setName}
          error={invalid.name ? t("form.errors.name") : undefined}
        />
        <TextField
          label={t("form.storeId")}
          hint={t("form.storeIdHint")}
          value={storeId}
          mono
          onChange={setStoreId}
          error={invalid.storeId ? t("form.errors.storeId") : undefined}
        />
        <div className="grid grid-cols-2 gap-3">
          <FormSelect
            label={t("form.os")}
            value={os}
            options={[
              { value: "android", label: tc("os.android") },
              { value: "ios", label: tc("os.ios") },
            ]}
            onChange={(value) => {
              setOs(value === "ios" ? "ios" : "android");
            }}
          />
          <FormSelect
            label={t("form.cohortAge")}
            value={cohortAge}
            options={COHORT_AGES.map((value) => ({ value, label: value.toUpperCase() }))}
            onChange={(value) => {
              setCohortAge(pick(COHORT_AGES, value, "d7"));
            }}
          />
        </div>
        <FormSelect
          label={t("form.monetization")}
          hint={existing !== null && existing.monetization === null ? t("form.monetizationUnsetHint") : undefined}
          value={monetization}
          options={MONETIZATIONS.map((value) => ({ value, label: t(`monetization.${value}`) }))}
          onChange={(value) => {
            setMonetization(pick(MONETIZATIONS, value, "iaa"));
          }}
        />
        {save.isError ? (
          <p role="alert" className="rounded-control bg-destructive-soft px-3 py-2 text-table text-destructive">
            {errorMessage(t, save.error)}
          </p>
        ) : null}
      </form>
    </Drawer>
  );
}
