import { Plus } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Drawer } from "../../../components/Drawer";
import { ErrorState } from "../../../components/ErrorState";
import { formatPercent } from "../../../components/format";
import { Skeleton } from "../../../components/Skeleton";
import { useToast } from "../../../components/Toast";
import { CheckboxField } from "../access/fields";
import { errorMessage, FormSelect, TextField } from "../connections/form-kit";

import { useRevenueSettings, useSaveRevenueSettings } from "./api";
import { fromPercent, streamShare, toPercent } from "./revenueShare";

import type { Schemas } from "../../../api/client";
import type { ShareInput, StreamShare } from "./revenueShare";

interface RevenueDrawerProps {
  app: Schemas["App"];
  onClose: () => void;
}

interface FeeRow {
  key: number;
  stream: Schemas["RevenueStream"];
  effectiveFrom: string;
  rate: string;
}

interface Draft {
  priceBasis: Schemas["PriceBasis"];
  tax: string;
  refund: string;
  iapVerified: boolean;
  fees: FeeRow[];
}

type FeeError = Partial<Record<"effectiveFrom" | "rate", string>>;

interface Errors {
  tax?: string;
  refund?: string;
  fees: FeeError[];
}

const PRICE_BASES: readonly Schemas["PriceBasis"][] = ["gross_incl_tax", "gross_excl_tax", "net"];
const STREAMS: readonly Schemas["RevenueStream"][] = ["iap", "sub"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const NO_ERRORS: Errors = { fees: [] };

const today = (): string => new Date().toISOString().slice(0, 10);

const draftOf = (settings: Schemas["RevenueSettings"]): Draft => ({
  priceBasis: settings.price_basis,
  tax: toPercent(settings.tax_rate),
  refund: toPercent(settings.refund_rate),
  iapVerified: settings.iap_verified,
  fees: settings.fees.map((fee, key) => ({
    key,
    stream: fee.stream,
    effectiveFrom: fee.effective_from,
    rate: toPercent(fee.rate),
  })),
});

const toBody = (draft: Draft): Schemas["RevenueSettingsInput"] | null => {
  const tax = fromPercent(draft.tax);
  const refund = fromPercent(draft.refund);
  const fees = draft.fees.map((row) => ({
    stream: row.stream,
    effective_from: row.effectiveFrom,
    rate: fromPercent(row.rate),
  }));
  if (tax === null || refund === null || fees.some((fee) => fee.rate === null || !DAY.test(fee.effective_from))) {
    return null;
  }
  return {
    price_basis: draft.priceBasis,
    tax_rate: tax,
    refund_rate: refund,
    iap_verified: draft.iapVerified,
    fees: fees.map((fee) => ({ ...fee, rate: fee.rate ?? "0" })),
  };
};

export function RevenueDrawer({ app, onClose }: RevenueDrawerProps) {
  const { t } = useTranslation("settingsApps");
  const { t: tc } = useTranslation("settingsCommon");
  const formId = useId();
  const settings = useRevenueSettings(app.id);
  const save = useSaveRevenueSettings();

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("revenue.title", { name: app.name })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc("actions.cancel")}
          </Button>
          <Button type="submit" form={formId} loading={save.isPending} disabled={settings.data === undefined}>
            {t("revenue.submit")}
          </Button>
        </>
      }
    >
      {settings.isPending ? (
        <div className="flex flex-col gap-4" aria-busy="true">
          <Skeleton className="h-10" />
          <Skeleton className="h-8" />
          <Skeleton className="h-24" />
        </div>
      ) : settings.isError ? (
        <ErrorState title={t("revenue.loadError")} onRetry={() => void settings.refetch()} />
      ) : (
        <RevenueForm formId={formId} app={app} initial={draftOf(settings.data)} save={save} onSaved={onClose} />
      )}
    </Drawer>
  );
}

interface RevenueFormProps {
  formId: string;
  app: Schemas["App"];
  initial: Draft;
  save: ReturnType<typeof useSaveRevenueSettings>;
  onSaved: () => void;
}

function RevenueForm({ formId, app, initial, save, onSaved }: RevenueFormProps) {
  const { t } = useTranslation("settingsApps");
  const { toast } = useToast();
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Errors>(NO_ERRORS);
  const [nextKey, setNextKey] = useState(initial.fees.length);

  const patch = (next: Partial<Draft>): void => {
    setDraft((current) => ({ ...current, ...next }));
  };
  const patchFee = (key: number, next: Partial<FeeRow>): void => {
    setDraft((current) => ({
      ...current,
      fees: current.fees.map((row) => (row.key === key ? { ...row, ...next } : row)),
    }));
  };

  const validate = (): Errors => {
    const percent = (value: string): string | undefined =>
      fromPercent(value) === null ? t("revenue.errors.percent") : undefined;
    const seen = new Set<string>();
    const fees = draft.fees.map((row): FeeError => {
      const pair = `${row.stream}:${row.effectiveFrom}`;
      const duplicate = seen.has(pair);
      seen.add(pair);
      const day = !DAY.test(row.effectiveFrom)
        ? t("revenue.errors.date")
        : duplicate
          ? t("revenue.errors.duplicate")
          : undefined;
      const rate = percent(row.rate);
      return { ...(day ? { effectiveFrom: day } : {}), ...(rate ? { rate } : {}) };
    });
    const tax = percent(draft.tax);
    const refund = percent(draft.refund);
    return { ...(tax ? { tax } : {}), ...(refund ? { refund } : {}), fees };
  };

  const submit = (): void => {
    const found = validate();
    setErrors(found);
    const body = toBody(draft);
    if (found.tax || found.refund || found.fees.some((fee) => fee.effectiveFrom ?? fee.rate) || body === null) return;
    save.mutate(
      { appId: app.id, body },
      {
        onSuccess: () => {
          toast({ message: t("revenue.saved", { name: app.name }), kind: "success" });
          onSaved();
        },
      },
    );
  };

  const addFee = (): void => {
    const stream: Schemas["RevenueStream"] = app.monetization === "iap" ? "iap" : "sub";
    patch({ fees: [...draft.fees, { key: nextKey, stream, effectiveFrom: today(), rate: "" }] });
    setNextKey(nextKey + 1);
  };

  return (
    <form
      id={formId}
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <p className="text-table text-foreground-muted">{t("revenue.intro")}</p>
      <FormSelect
        label={t("revenue.priceBasis")}
        hint={t("revenue.priceBasisHint")}
        value={draft.priceBasis}
        options={PRICE_BASES.map((value) => ({ value, label: t(`revenue.basis.${value}`) }))}
        onChange={(value) => {
          patch({ priceBasis: PRICE_BASES.find((basis) => basis === value) ?? "gross_incl_tax" });
        }}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label={t("revenue.tax")}
          hint={draft.priceBasis === "gross_incl_tax" ? undefined : t("revenue.taxUnused")}
          value={draft.tax}
          inputMode="decimal"
          onChange={(tax) => {
            patch({ tax });
          }}
          error={errors.tax}
        />
        <TextField
          label={t("revenue.refund")}
          value={draft.refund}
          inputMode="decimal"
          onChange={(refund) => {
            patch({ refund });
          }}
          error={errors.refund}
        />
      </div>
      <div className="flex flex-col gap-1">
        <CheckboxField
          label={t("revenue.iapVerified")}
          checked={draft.iapVerified}
          onChange={(iapVerified) => {
            patch({ iapVerified });
          }}
        />
        <p className="text-caption text-foreground-muted">{t("revenue.iapVerifiedHint")}</p>
      </div>

      <section aria-labelledby={`${formId}-fees`} className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 id={`${formId}-fees`} className="text-label text-foreground">
            {t("revenue.fees.title")}
          </h3>
          <Button variant="secondary" onClick={addFee}>
            <Plus aria-hidden="true" className="size-4" />
            {t("revenue.fees.add")}
          </Button>
        </div>
        <p className="text-caption text-foreground-muted">
          {draft.fees.length === 0 ? t("revenue.fees.empty") : t("revenue.fees.hint")}
        </p>
        {draft.fees.length > 0 ? (
          <ol className="flex flex-col gap-3">
            {draft.fees.map((row, index) => (
              <li key={row.key} className="rounded-control border border-border p-3">
                <div role="group" aria-labelledby={`${formId}-fee-${row.key}`} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span id={`${formId}-fee-${row.key}`} className="text-label text-foreground-muted">
                      {t("revenue.fees.row", { n: index + 1 })}
                    </span>
                    <Button
                      variant="ghost"
                      aria-label={t("revenue.fees.removeFor", { n: index + 1 })}
                      onClick={() => {
                        patch({ fees: draft.fees.filter((fee) => fee.key !== row.key) });
                        setErrors(NO_ERRORS);
                      }}
                    >
                      {t("revenue.fees.remove")}
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <FormSelect
                      className="col-span-2 sm:col-span-1"
                      label={t("revenue.fees.stream")}
                      value={row.stream}
                      options={STREAMS.map((value) => ({ value, label: t(`revenue.stream.${value}`) }))}
                      onChange={(value) => {
                        patchFee(row.key, { stream: value === "iap" ? "iap" : "sub" });
                      }}
                    />
                    <TextField
                      label={t("revenue.fees.from")}
                      type="date"
                      value={row.effectiveFrom}
                      onChange={(effectiveFrom) => {
                        patchFee(row.key, { effectiveFrom });
                      }}
                      error={errors.fees[index]?.effectiveFrom}
                    />
                    <TextField
                      label={t("revenue.fees.rate")}
                      value={row.rate}
                      inputMode="decimal"
                      onChange={(rate) => {
                        patchFee(row.key, { rate });
                      }}
                      error={errors.fees[index]?.rate}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        ) : null}
      </section>

      <SharePreview id={`${formId}-preview`} app={app} draft={draft} />

      {save.isError ? (
        <p role="alert" className="rounded-control bg-destructive-soft px-3 py-2 text-table text-destructive">
          {errorMessage(t, save.error)}
        </p>
      ) : null}
    </form>
  );
}

function SharePreview({ id, app, draft }: { id: string; app: Schemas["App"]; draft: Draft }) {
  const { t } = useTranslation("settingsApps");
  const shares = useMemo((): Record<Schemas["RevenueStream"], StreamShare> | null => {
    const body = toBody(draft);
    if (body === null) return null;
    const input: ShareInput = {
      monetization: app.monetization,
      os: app.os,
      priceBasis: body.price_basis,
      taxRate: Number(body.tax_rate),
      refundRate: Number(body.refund_rate),
      iapVerified: body.iap_verified,
      fees: body.fees,
    };
    const day = today();
    return { iap: streamShare(input, "iap", day), sub: streamShare(input, "sub", day) };
  }, [app.monetization, app.os, draft]);

  return (
    <section aria-labelledby={id} className="rounded-control border border-border bg-surface-muted p-3">
      <h3 id={id} className="text-label text-foreground">
        {t("revenue.preview.title")}
      </h3>
      {shares === null ? (
        <p className="mt-2 text-caption text-foreground-muted">{t("revenue.preview.invalid")}</p>
      ) : (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-table">
          <dt className="text-foreground-muted">{t("revenue.stream.ad")}</dt>
          <dd className="tabular-nums">{formatPercent(1, 0)}</dd>
          {STREAMS.map((stream) => {
            const share = shares[stream];
            return (
              <div key={stream} className="contents">
                <dt className="text-foreground-muted">{t(`revenue.stream.${stream}`)}</dt>
                <dd>
                  {share.counted ? (
                    <span className="tabular-nums">{formatPercent(share.share, 2)}</span>
                  ) : (
                    <span className="text-foreground-muted">
                      {t("revenue.preview.notCounted")}: {t(`revenue.preview.${share.reason}`)}
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
