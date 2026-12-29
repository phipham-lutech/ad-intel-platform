import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Panel } from "../../../components/Panel";
import { errorMessage, FormSelect, StatusPill, TextField } from "../connections/form-kit";

import { usePreviewNaming } from "./api";

import type { Schemas } from "../../../api/client";

interface NamingPreviewPanelProps {
  versions: readonly Schemas["NamingConvention"][];
  selectedId: string;
  onSelect: (id: string) => void;
}

export function NamingPreviewPanel({ versions, selectedId, onSelect }: NamingPreviewPanelProps) {
  const { t } = useTranslation("settingsNaming");
  const [sample, setSample] = useState("");
  const preview = usePreviewNaming();
  const entries = Object.entries(preview.data?.attributes ?? {});

  const run = (): void => {
    if (sample.trim() === "" || selectedId === "") return;
    preview.mutate({ id: selectedId, name: sample.trim() });
  };

  return (
    <Panel title={t("preview.title")}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          run();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-[200px_1fr_auto] sm:items-start">
          <FormSelect
            label={t("preview.version")}
            value={selectedId}
            options={versions.map((item) => ({
              value: item.id,
              label: `v${String(item.version)} · ${t(`versions.status.${item.status}`)}`,
            }))}
            onChange={(id) => {
              preview.reset();
              onSelect(id);
            }}
          />
          <TextField
            label={t("preview.sample")}
            hint={t("preview.sampleHint")}
            mono
            value={sample}
            onChange={setSample}
          />
          <Button
            type="submit"
            variant="secondary"
            className="sm:mt-[22px]"
            loading={preview.isPending}
            disabled={sample.trim() === ""}
          >
            {t("preview.run")}
          </Button>
        </div>
        <div aria-live="polite" className="min-h-10">
          {preview.isError ? (
            <p role="alert" className="text-table text-destructive">
              {errorMessage(t, preview.error)}
            </p>
          ) : null}
          {preview.data ? (
            <div className="flex flex-col gap-2">
              <StatusPill tone={preview.data.matched ? "success" : "warning"} className="self-start">
                {preview.data.matched ? t("preview.matched") : t("preview.unmatched")}
              </StatusPill>
              {entries.length > 0 ? (
                <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-table">
                  {entries.map(([attribute, value]) => (
                    <div key={attribute} className="contents">
                      <dt className="font-mono text-label font-normal text-foreground-muted">{attribute}</dt>
                      <dd className="font-medium">{value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </div>
          ) : preview.isPending || preview.isError ? null : (
            <p className="text-table text-foreground-muted">{t("preview.idle")}</p>
          )}
        </div>
      </form>
    </Panel>
  );
}
