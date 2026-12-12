import { useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { useMe } from "../../app/api";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";

import { isSessionExpired, isTwoFactorEnrolmentRequired, translateError } from "./errors";
import { loginPathFor, mustSetUpTwoFactor, TWO_FACTOR_PATH } from "./paths";

import type { ReactNode } from "react";

function GateFallback({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center bg-background px-4">{children}</div>;
}

export function AuthGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation("auth");
  const router = useRouter();
  const location = useRouterState({ select: (state) => state.location });
  const me = useMe();
  const current = `${location.pathname}${location.searchStr}`;
  const onSetup = location.pathname === TWO_FACTOR_PATH;
  const expired = me.isError && isSessionExpired(me.error);
  const enrolling = me.isError && isTwoFactorEnrolmentRequired(me.error);
  const forced = !onSetup && (enrolling || (me.data !== undefined && mustSetUpTwoFactor(me.data)));
  const target = expired ? loginPathFor(current) : forced ? TWO_FACTOR_PATH : null;

  useEffect(() => {
    if (target !== null) router.history.replace(target);
  }, [router, target]);

  if (target !== null) return <GateFallback>{null}</GateFallback>;
  if (me.isPending) {
    return (
      <GateFallback>
        <div role="status" aria-label={t("gate.loading")} className="flex w-60 flex-col gap-2">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-4 w-full" />
        </div>
      </GateFallback>
    );
  }
  if (me.isError && !enrolling) {
    return (
      <GateFallback>
        <ErrorState
          title={t("gate.error")}
          description={translateError(t, me.error)}
          onRetry={() => {
            void me.refetch();
          }}
        />
      </GateFallback>
    );
  }
  return <>{children}</>;
}
