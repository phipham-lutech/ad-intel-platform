import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { useApps } from "../../app/api";
import { Button } from "../../components/Button";
import { cn } from "../../components/cn";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { filterWindow, formatRangeCaption, PLATFORM_VALUES } from "../../components/filters";
import { Panel } from "../../components/Panel";
import { SelectField } from "../../components/SelectField";
import { Skeleton } from "../../components/Skeleton";
import { useCreativeCost } from "../attribute-intel/api";
import { usePlatformName } from "../campaigns/display";

import { CostAnswer } from "./CostAnswer";
import { unlabelledAttributes } from "./costModel";
import { CreativeTiles } from "./CreativeTiles";
import { KindTable } from "./KindTable";
import { Segmented } from "./Segmented";

import type { FilterState } from "../../components/filters";
import type { CreativeCost } from "../attribute-intel/model";
import type { ReactNode } from "react";

interface CostKindsScreenProps {
  filters: FilterState;
  onFiltersChange: (next: FilterState) => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h3 className="text-body font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function KindsSkeleton() {
  const { t } = useTranslation("insights");
  return (
    <div role="status" aria-busy="true" aria-label={t("kinds.loading")} className="flex flex-col gap-6">
      <Skeleton className="h-36 w-full" />
      <div className="flex flex-col gap-2">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-control w-full" />
        ))}
      </div>
    </div>
  );
}

function KindsBody({
  data,
  filters,
  platformName,
}: {
  data: CreativeCost;
  filters: FilterState;
  platformName: string;
}) {
  const { t } = useTranslation("insights");
  const { t: tc } = useTranslation("creatives");
  const missing = unlabelledAttributes(data);
  const missingNote =
    missing.length === 0 || data.total.compared === 0
      ? null
      : t("kinds.missing", {
          attributes: missing.map((name) => tc(`attributes.names.${name}`, { defaultValue: name })).join(", "),
        });

  return (
    <div className="flex flex-col gap-7">
      <CostAnswer data={data} platformName={platformName} range={formatRangeCaption(data)} />
      {data.groups.length === 0 && missingNote === null ? null : (
        <Section title={t("kinds.compareTitle")}>
          {data.groups.length === 0 ? null : <KindTable data={data} filters={filters} platformName={platformName} />}
          {missingNote === null ? null : <p className="text-label font-normal text-foreground-muted">{missingNote}</p>}
        </Section>
      )}
      {data.creatives.length === 0 ? null : (
        <Section title={t("kinds.tiles.title")}>
          <CreativeTiles label={t("kinds.tiles.title")} creatives={data.creatives} filters={filters} />
        </Section>
      )}
    </div>
  );
}

export function CostKindsScreen({ filters, onFiltersChange }: CostKindsScreenProps) {
  const { t } = useTranslation("insights");
  const nameOf = usePlatformName();
  const navigate = useNavigate();
  const apps = useApps();
  const appId = filters.app === "all" ? null : filters.app;
  const cost = useCreativeCost(appId, {
    window: filterWindow(filters),
    platform: filters.platform === "all" ? null : filters.platform,
  });
  const data = cost.data;

  const withPlatform = (platform: string): FilterState => ({
    ...filters,
    platform: PLATFORM_VALUES.find((value) => value === platform) ?? filters.platform,
  });
  const choosePlatform = (platform: string): void => {
    onFiltersChange(withPlatform(platform));
  };

  const appPicker = (
    <SelectField
      label={t("kinds.appPicker")}
      value={appId ?? ""}
      options={[
        { value: "", label: t("kinds.appPlaceholder") },
        ...(apps.data ?? []).map((app) => ({ value: app.id, label: app.name })),
      ]}
      onChange={(next) => {
        void navigate({
          to: "/insights",
          search: (previous) => ({ ...previous, app: next === "" ? undefined : next }),
        });
      }}
      className="w-60"
    />
  );

  let body: ReactNode;
  if (appId === null) {
    body = <EmptyState title={t("kinds.needApp")} description={t("kinds.needAppHint")} action={appPicker} />;
  } else if (cost.isError) {
    body =
      cost.error.code === "APP_NOT_FOUND" ? (
        <EmptyState title={t("kinds.notFound")} action={appPicker} />
      ) : (
        <ErrorState
          title={t("kinds.error")}
          onRetry={() => {
            void cost.refetch();
          }}
        />
      );
  } else if (data === undefined) {
    body = <KindsSkeleton />;
  } else if (data.platform === null || data.total.creatives === 0) {
    body = (
      <EmptyState
        title={
          data.platform === null
            ? t("kinds.noSpend")
            : t("kinds.noSpendOnPlatform", { platform: nameOf(data.platform) })
        }
        description={t("kinds.noSpendHint")}
        action={
          data.platforms.length === 0 ? null : (
            <span className="flex flex-wrap justify-center gap-2">
              {data.platforms.map(({ platform }) => (
                <Button
                  key={platform}
                  variant="secondary"
                  onClick={() => {
                    choosePlatform(platform);
                  }}
                >
                  {t("kinds.seePlatform", { platform: nameOf(platform) })}
                </Button>
              ))}
            </span>
          )
        }
      />
    );
  } else {
    body = (
      <KindsBody
        key={`${data.app_id}:${data.platform}`}
        data={data}
        filters={withPlatform(data.platform)}
        platformName={nameOf(data.platform)}
      />
    );
  }

  const compared = data?.platform ?? null;
  const showSwitch =
    appId !== null && !cost.isError && data !== undefined && data.total.creatives > 0 && data.platforms.length > 1;

  return (
    <Panel
      id="creative-kinds"
      title={t("kinds.title")}
      actions={
        showSwitch && compared !== null ? (
          <Segmented
            label={t("kinds.platformSwitch")}
            options={data.platforms.map(({ platform }) => ({ value: platform, label: nameOf(platform) }))}
            value={compared}
            onChange={choosePlatform}
          />
        ) : undefined
      }
      bodyClassName="@container"
    >
      <div
        aria-busy={cost.isFetching || undefined}
        className={cn("transition-opacity", cost.isPlaceholderData && "opacity-60")}
      >
        {body}
      </div>
    </Panel>
  );
}
