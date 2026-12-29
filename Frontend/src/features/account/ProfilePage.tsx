import { Link } from "@tanstack/react-router";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { useMe } from "../../app/api";
import { cn } from "../../components/cn";
import { ErrorState } from "../../components/ErrorState";
import { PageHeader } from "../../components/PageHeader";
import { Skeleton } from "../../components/Skeleton";
import { TWO_FACTOR_PATH } from "../auth/paths";

import { AvatarPickerPanel } from "./AvatarPickerPanel";
import { ChangePasswordPanel } from "./ChangePasswordPanel";
import { ProfileCard } from "./ProfileCard";
import { roleName } from "./roleName";
import { UserAvatar } from "./UserAvatar";

import type { Schemas } from "../../api/client";
import type { ReactNode } from "react";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-label font-normal text-foreground-muted">{label}</dt>
      <dd className="mt-1 text-body font-medium break-words">{children}</dd>
    </div>
  );
}

function Identity({ user }: { user: Schemas["CurrentUser"] }) {
  const { t } = useTranslation("account");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-w-0 items-center gap-4">
        <UserAvatar name={user.display_name} email={user.email} avatar={user.avatar} size="lg" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <p className="max-w-full truncate text-page">{user.display_name}</p>
            {user.roles.map((role) => (
              <span key={role} className="rounded-badge bg-primary-soft px-1.5 py-0.5 text-label text-primary-soft-fg">
                {roleName(role)}
              </span>
            ))}
          </div>
          <p className="truncate text-body text-foreground-muted">{user.email}</p>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-4">
        <Fact label={t("summary.appScope")}>
          {user.app_scope.all ? t("summary.allApps") : t("summary.someApps", { count: user.app_scope.app_ids.length })}
        </Fact>
        <Fact label={t("summary.permissions")}>
          <span className="num">{t("summary.permissionCount", { count: user.permissions.length })}</span>
        </Fact>
      </dl>
    </div>
  );
}

function TwoFactorRow({ user }: { user: Schemas["CurrentUser"] }) {
  const { t } = useTranslation("account");
  const enabled = user.two_factor_enabled;
  const Icon = enabled ? ShieldCheck : ShieldOff;
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3">
      <span
        aria-hidden="true"
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-control",
          enabled ? "bg-success-soft text-success" : "bg-surface-muted text-foreground-muted",
        )}
      >
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 id={titleId} className="text-body font-semibold">
            {t("twoFactor.title")}
          </h3>
          <p role="status" className="inline-flex items-center gap-1.5 text-label">
            <span
              aria-hidden="true"
              className={cn("size-2 rounded-full", enabled ? "bg-success" : "bg-foreground-subtle")}
            />
            {enabled ? t("twoFactor.on") : t("twoFactor.off")}
          </p>
        </div>
        <p className="mt-0.5 text-table text-foreground-muted">
          {enabled ? t("twoFactor.onBody") : t("twoFactor.offBody")}
          {user.two_factor_required ? ` ${t("twoFactor.required")}` : null}
        </p>
      </div>
      <Link
        to={TWO_FACTOR_PATH}
        className="inline-flex h-control shrink-0 items-center justify-center rounded-control border border-border-strong bg-surface px-3.5 text-table font-semibold hover:border-border-hover hover:bg-wash"
      >
        {enabled ? t("twoFactor.manage") : t("twoFactor.enable")}
      </Link>
    </section>
  );
}

export function ProfilePage() {
  const { t } = useTranslation("account");
  const me = useMe();
  const user = me.data;

  return (
    <>
      <PageHeader title={t("title")} meta={[t("context")]} />
      {user ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <ProfileCard title={t("summary.title")}>
            <Identity user={user} />
            <AvatarPickerPanel user={user} />
          </ProfileCard>
          <ProfileCard title={t("security.title")}>
            <TwoFactorRow user={user} />
            <ChangePasswordPanel />
          </ProfileCard>
        </div>
      ) : me.isError ? (
        <ErrorState
          onRetry={() => {
            void me.refetch();
          }}
        />
      ) : (
        <div role="status" aria-label={t("loading")} className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-112 w-full" />
          <Skeleton className="h-112 w-full" />
        </div>
      )}
    </>
  );
}
