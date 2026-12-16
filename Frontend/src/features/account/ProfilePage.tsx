import { Link } from "@tanstack/react-router";
import { ShieldCheck, ShieldOff, UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useMe } from "../../app/api";
import { cn } from "../../components/cn";
import { ErrorState } from "../../components/ErrorState";
import { PageHeader } from "../../components/PageHeader";
import { Panel } from "../../components/Panel";
import { Skeleton } from "../../components/Skeleton";
import { TWO_FACTOR_PATH } from "../auth/paths";

import { ChangePasswordPanel } from "./ChangePasswordPanel";
import { UserAvatar } from "./UserAvatar";

import type { Schemas } from "../../api/client";
import type { ReactNode } from "react";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 py-3">
      <dt className="text-label font-normal text-foreground-muted">{label}</dt>
      <dd className="mt-0.5 text-body font-medium break-words">{children}</dd>
    </div>
  );
}

function TwoFactorStatus({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation("account");
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className={cn("size-2 rounded-full", enabled ? "bg-success" : "bg-foreground-subtle")} />
      {enabled ? t("twoFactor.on") : t("twoFactor.off")}
    </span>
  );
}

function SummaryPanel({ user }: { user: Schemas["CurrentUser"] }) {
  const { t } = useTranslation("account");
  return (
    <section aria-labelledby="profile-summary" className="min-w-0 rounded-panel border border-border bg-surface">
      <h2 id="profile-summary" className="sr-only">
        {t("summary.title")}
      </h2>
      <div className="flex items-center gap-4 p-4 sm:p-5">
        <UserAvatar name={user.display_name} email={user.email} size="lg" className="rounded-panel" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <p className="truncate text-[20px] leading-7 font-semibold tracking-tight">{user.display_name}</p>
            {user.roles.map((role) => (
              <span key={role} className="rounded-badge bg-primary-soft px-1.5 py-0.5 text-label text-primary-soft-fg">
                {role}
              </span>
            ))}
          </div>
          <p className="truncate text-body text-foreground-muted">{user.email}</p>
        </div>
      </div>
      <dl className="grid gap-x-6 border-t border-border px-4 sm:grid-cols-2 sm:px-5 xl:grid-cols-4">
        <Fact label={t("summary.role")}>{user.roles.join(", ") || t("summary.none")}</Fact>
        <Fact label={t("summary.appScope")}>
          {user.app_scope.all ? t("summary.allApps") : t("summary.someApps", { count: user.app_scope.app_ids.length })}
        </Fact>
        <Fact label={t("summary.twoFactor")}>
          <TwoFactorStatus enabled={user.two_factor_enabled} />
        </Fact>
        <Fact label={t("summary.permissions")}>
          <span className="num">{t("summary.permissionCount", { count: user.permissions.length })}</span>
        </Fact>
      </dl>
    </section>
  );
}

function TwoFactorPanel({ user }: { user: Schemas["CurrentUser"] }) {
  const { t } = useTranslation("account");
  const enabled = user.two_factor_enabled;
  const Icon = enabled ? ShieldCheck : ShieldOff;
  return (
    <Panel title={t("twoFactor.title")} bodyClassName="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-panel",
            enabled ? "bg-success-soft text-success" : "bg-surface-muted text-foreground-muted",
          )}
        >
          <Icon className="size-5" />
        </span>
        <div className="min-w-0">
          <p role="status" className="text-body font-medium">
            <TwoFactorStatus enabled={enabled} />
          </p>
          <p className="mt-0.5 text-table text-foreground-muted">
            {enabled ? t("twoFactor.onBody") : t("twoFactor.offBody")}
          </p>
          {user.two_factor_required ? (
            <p className="mt-1 text-table text-foreground-muted">{t("twoFactor.required")}</p>
          ) : null}
        </div>
      </div>
      <Link
        to={TWO_FACTOR_PATH}
        className={cn(
          "inline-flex h-8 items-center justify-center self-start rounded-control border px-3 text-table font-medium",
          enabled
            ? "border-border-strong bg-surface text-foreground hover:border-foreground-subtle"
            : "border-primary bg-primary text-primary-foreground hover:border-primary-hover hover:bg-primary-hover",
        )}
      >
        {enabled ? t("twoFactor.manage") : t("twoFactor.enable")}
      </Link>
    </Panel>
  );
}

export function ProfilePage() {
  const { t } = useTranslation("account");
  const me = useMe();
  const user = me.data;

  return (
    <>
      <PageHeader title={t("title")} identity={{ icon: UserRound, tone: "violet", context: t("context") }} />
      {user ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <SummaryPanel user={user} />
            <ChangePasswordPanel />
          </div>
          <div className="min-w-0">
            <TwoFactorPanel user={user} />
          </div>
        </div>
      ) : me.isError ? (
        <ErrorState
          onRetry={() => {
            void me.refetch();
          }}
        />
      ) : (
        <div role="status" aria-label={t("loading")} className="flex flex-col gap-3">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      )}
    </>
  );
}
