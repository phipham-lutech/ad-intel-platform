import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useApps } from "../../app/api";
import { Button } from "../../components/Button";
import { cn } from "../../components/cn";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { filterWindow } from "../../components/filters";
import { Panel } from "../../components/Panel";
import { SelectField } from "../../components/SelectField";
import { Skeleton } from "../../components/Skeleton";
import { useWinningPattern } from "../attribute-intel/api";
import { rankingLabel } from "../attribute-intel/labels";
import { DEFAULT_MIN_SPEND, DEFAULT_RANKING, RANKING_METRICS } from "../attribute-intel/model";

import { HookTimingStrip } from "./HookTimingStrip";
import { orderPatternRows, PatternTable, ValueDetail } from "./PatternTable";
import { Segmented } from "./Segmented";
import { TopCreativeGrid } from "./TopCreativeGrid";

import type { FilterState } from "../../components/filters";
import type { RankingMetric, WinningPattern } from "../attribute-intel/model";
import type { ReactNode } from "react";

const MAX_MIN_SPEND = 1_000_000;

const parseMinSpend = (raw: string): number | null => {
  const value = Number(raw);
  return raw.trim() !== "" && Number.isFinite(value) && value >= 0 && value <= MAX_MIN_SPEND ? value : null;
};

function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex min-w-0 flex-col gap-3", className)}>
      <h3 className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function PatternSkeleton() {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-3 p-4">
      {Array.from({ length: 6 }, (_, index) => (
        <Skeleton key={index} className="h-8 w-full" />
      ))}
    </div>
  );
}

function PatternBody({ pattern }: { pattern: WinningPattern }) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("creatives");
  const rows = orderPatternRows(pattern);
  const [picked, setPicked] = useState<string | null>(null);
  const selected =
    rows.find((row) => row.attribute === picked) ?? rows.find((row) => row.typical !== null) ?? rows[0] ?? null;

  return (
    <div className="flex flex-col gap-6 p-4">
      <div className="grid gap-4 @5xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0 self-start overflow-hidden rounded-control border border-border">
          <PatternTable pattern={pattern} selected={selected?.attribute ?? null} onSelect={setPicked} />
        </div>
        <Section
          title={
            selected === null
              ? t("pattern.detail.hint")
              : t("pattern.detail.title", {
                  attribute: tc(`attributes.names.${selected.attribute}`, { defaultValue: selected.attribute }),
                })
          }
          className="@container self-start rounded-control border border-border p-4"
        >
          {selected === null ? null : <ValueDetail entry={selected} />}
        </Section>
      </div>
      <Section title={t("pattern.hook.title")}>
        <p className="text-caption text-foreground-muted">{t("pattern.hook.caption")}</p>
        <HookTimingStrip timing={pattern.hook_timing} />
      </Section>
      <Section title={t("pattern.topCreatives.title")}>
        <TopCreativeGrid pattern={pattern} />
      </Section>
    </div>
  );
}

export function WinningPatternTab({ filters }: { filters: FilterState }) {
  const { t } = useTranslation("insights");
  const { t: ta } = useTranslation("attributeIntel");
  const navigate = useNavigate();
  const apps = useApps();
  const [ranking, setRanking] = useState<RankingMetric>(DEFAULT_RANKING);
  const [minSpendDraft, setMinSpendDraft] = useState(String(DEFAULT_MIN_SPEND));
  const [minSpend, setMinSpend] = useState(DEFAULT_MIN_SPEND);

  const appId = filters.app === "all" ? null : filters.app;
  const pattern = useWinningPattern(
    appId,
    {
      window: filterWindow(filters),
      ranking,
      minSpend,
      platform: filters.platform === "all" ? null : filters.platform,
    },
    true,
  );

  const chooseApp = (next: string): void => {
    void navigate({ to: "/insights", search: (previous) => ({ ...previous, app: next === "" ? undefined : next }) });
  };

  const commitMinSpend = (): void => {
    const parsed = parseMinSpend(minSpendDraft);
    if (parsed === null) setMinSpendDraft(String(minSpend));
    else setMinSpend(parsed);
  };

  const appPicker = (
    <SelectField
      label={t("pattern.appPicker")}
      value={appId ?? ""}
      options={[
        { value: "", label: t("pattern.appPlaceholder") },
        ...(apps.data ?? []).map((app) => ({ value: app.id, label: app.name })),
      ]}
      onChange={chooseApp}
      className="w-60"
    />
  );

  let body: ReactNode;
  const data = pattern.data;
  if (appId === null) {
    body = <EmptyState title={t("pattern.needApp")} description={t("pattern.needAppHint")} action={appPicker} />;
  } else if (pattern.isError) {
    body =
      pattern.error.code === "APP_NOT_FOUND" ? (
        <EmptyState title={t("pattern.notFound")} action={appPicker} />
      ) : (
        <ErrorState
          onRetry={() => {
            void pattern.refetch();
          }}
        />
      );
  } else if (data === undefined) {
    body = <PatternSkeleton />;
  } else if (data.status === "insufficient") {
    const reason = data.reason ?? "too_few_candidates";
    body = (
      <EmptyState
        title={t("pattern.insufficient.title")}
        description={t(`pattern.insufficient.${reason}`, {
          candidates: data.candidates,
          metric: rankingLabel(ta, data.ranking),
        })}
        action={
          ranking === "spend" ? null : (
            <Button
              variant="secondary"
              onClick={() => {
                setRanking("spend");
              }}
            >
              {t("pattern.insufficient.rankBySpend")}
            </Button>
          )
        }
      />
    );
  } else {
    body = <PatternBody key={`${data.app_id}:${data.ranking}`} pattern={data} />;
  }

  return (
    <Panel id="winning-pattern" title={t("pattern.title")} bodyClassName="p-0 @container">
      <div className="flex flex-col gap-3 border-b border-border px-4 py-3">
        <p className="text-label font-normal text-foreground-muted">{t("pattern.note")}</p>
        {appId === null ? null : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Segmented
              label={t("pattern.rankingLabel")}
              options={RANKING_METRICS.map((value) => ({ value, label: rankingLabel(ta, value) }))}
              value={ranking}
              onChange={setRanking}
            />
            <label className="flex items-center gap-2 text-label text-foreground-muted">
              {t("pattern.minSpend")}
              <span className="relative inline-flex">
                <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-table">$</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={MAX_MIN_SPEND}
                  step={50}
                  value={minSpendDraft}
                  onChange={(event) => {
                    setMinSpendDraft(event.target.value);
                  }}
                  onBlur={commitMinSpend}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitMinSpend();
                  }}
                  className="num h-8 w-24 rounded-control border border-border-strong bg-surface pr-2 pl-5 text-table text-foreground hover:border-foreground-subtle"
                />
              </span>
            </label>
            {data?.status === "ready" ? (
              <p className="num text-label font-normal text-foreground-muted @3xl:ml-auto">
                {t("pattern.summary", {
                  topN: data.top_n,
                  candidates: data.candidates,
                  metric: rankingLabel(ta, data.ranking),
                })}
              </p>
            ) : null}
          </div>
        )}
      </div>
      <div className={cn("transition-opacity", pattern.isFetching && data !== undefined && "opacity-60")}>{body}</div>
    </Panel>
  );
}
