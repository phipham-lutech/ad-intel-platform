import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { formatInteger } from "../../../components/format";
import { errorMessage, StatusPill } from "../connections/form-kit";

import { useSaveAdjustToken } from "./api";

import type { Schemas } from "../../../api/client";
import type { ReactNode } from "react";

interface AdjustSyncDialogProps {
  result: Schemas["AdjustTokenSync"];
  onClose: () => void;
}

export function AdjustSyncDialog({ result, onClose }: AdjustSyncDialogProps) {
  const { t } = useTranslation("settingsApps");
  const { matched, unmatched } = result;
  const choices = unmatched.filter((app) => app.candidates.length > 0);
  const notFound = unmatched.filter((app) => app.candidates.length === 0);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("sync.title")}
      description={
        matched.length + unmatched.length === 0
          ? t("sync.allMapped")
          : t("sync.summary", { matched: matched.length, unmatched: unmatched.length })
      }
      className="max-h-[calc(100dvh-2rem)] w-[640px]"
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t("sync.close")}
        </Button>
      }
    >
      <div className="-mx-6 flex min-h-0 flex-col gap-5 overflow-y-auto px-6">
        {matched.length > 0 ? (
          <Section title={t("sync.matched")} count={matched.length}>
            {matched.map((match) => (
              <li key={match.app_id} className="flex flex-col gap-1 py-2">
                <AppName name={match.app_name} os={match.os} />
                <Evidence candidate={match} />
              </li>
            ))}
          </Section>
        ) : null}
        {choices.length > 0 ? (
          <Section title={t("sync.choose")} count={choices.length} hint={t("sync.chooseHint")}>
            {choices.map((app) => (
              <ChoiceRow key={app.app_id} app={app} />
            ))}
          </Section>
        ) : null}
        {notFound.length > 0 ? (
          <Section title={t("sync.notFound")} count={notFound.length} hint={t("sync.notFoundHint")}>
            {notFound.map((app) => (
              <li key={app.app_id} className="py-2">
                <AppName name={app.app_name} os={app.os} storeId={app.store_id} />
              </li>
            ))}
          </Section>
        ) : null}
      </div>
    </Dialog>
  );
}

interface SectionProps {
  title: string;
  count: number;
  hint?: string;
  children: ReactNode;
}

function Section({ title, count, hint, children }: SectionProps) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="text-table font-semibold">
        {title} <span className="num font-normal text-foreground-muted">({count})</span>
      </h3>
      {hint === undefined ? null : <p className="mt-1 text-label font-normal text-foreground-muted">{hint}</p>}
      <ul className="mt-2 divide-y divide-border border-y border-border">{children}</ul>
    </section>
  );
}

function AppName({ name, os, storeId }: { name: string; os: Schemas["Os"]; storeId?: string }) {
  const { t: tc } = useTranslation("settingsCommon");
  return (
    <div className="min-w-0 text-table">
      <span className="font-semibold break-words">{name}</span>
      <span className="text-foreground-muted"> · {tc(`os.${os}`)}</span>
      {storeId === undefined || storeId === name ? null : (
        <div className="font-mono text-label font-normal break-all text-foreground-muted">{storeId}</div>
      )}
    </div>
  );
}

function Evidence({ candidate }: { candidate: Schemas["AdjustTokenCandidate"] }) {
  const { t } = useTranslation("settingsApps");
  const reasons = [
    ...(candidate.same_store_id ? [t("sync.sameStoreId")] : []),
    ...(candidate.campaign_count > 0
      ? [
          t("sync.campaigns", {
            campaigns: formatInteger(candidate.campaign_count),
            installs: formatInteger(candidate.install_count),
          }),
        ]
      : []),
  ];
  return (
    <div className="min-w-0 text-table">
      <span className="break-words">{candidate.adjust_app_name || t("sync.unnamed")}</span>{" "}
      <span className="font-mono text-caption text-foreground-muted">{candidate.adjust_app_token}</span>
      <div className="text-label font-normal text-foreground-muted">{reasons.join(" · ")}</div>
    </div>
  );
}

function ChoiceRow({ app }: { app: Schemas["AdjustUnmatchedApp"] }) {
  const { t } = useTranslation("settingsApps");
  const save = useSaveAdjustToken();
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <li className="flex flex-col gap-2 py-2">
      <AppName name={app.app_name} os={app.os} storeId={app.store_id} />
      <ul className="flex flex-col gap-2">
        {app.candidates.map((candidate) => {
          const token = candidate.adjust_app_token;
          return (
            <li key={token} className="flex items-center justify-between gap-3">
              <Evidence candidate={candidate} />
              {save.isSuccess && picked === token ? (
                <StatusPill tone="success">{t("sync.used")}</StatusPill>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={t("sync.useFor", { token, name: app.app_name })}
                  loading={save.isPending && picked === token}
                  disabled={save.isPending || save.isSuccess}
                  onClick={() => {
                    setPicked(token);
                    save.mutate({ appId: app.app_id, token });
                  }}
                >
                  {t("sync.use")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {save.isError ? (
        <p role="alert" className="text-table text-destructive">
          {errorMessage(t, save.error)}
        </p>
      ) : null}
    </li>
  );
}
