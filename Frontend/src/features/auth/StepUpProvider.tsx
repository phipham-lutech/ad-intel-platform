import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "../../components/Toast";

import { ME_KEY } from "./api";
import { hasCode, isStepUpActive, STEP_UP_REQUIRED } from "./errors";
import { StepUpDialog } from "./StepUpDialog";

import type { Schemas } from "../../api/client";
import type { ReactNode } from "react";

interface StepUpApi {
  ensureStepUp: () => Promise<boolean>;
  withStepUp: <T>(action: () => Promise<T>) => Promise<T>;
}

const StepUpContext = createContext<StepUpApi | null>(null);

export const useStepUpAuth = (): StepUpApi => {
  const api = useContext(StepUpContext);
  if (!api) throw new Error("useStepUpAuth must be used within StepUpProvider");
  return api;
};

const formatTime = (iso: string): string =>
  new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

export function StepUpProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation("auth");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const pending = useRef<Promise<boolean> | null>(null);
  const settle = useRef<((granted: boolean) => void) | null>(null);

  const prompt = useCallback((): Promise<boolean> => {
    if (pending.current) return pending.current;
    const me = queryClient.getQueryData<Schemas["CurrentUser"]>(ME_KEY);
    setTwoFactorEnabled(me?.two_factor_enabled ?? false);
    const promise = new Promise<boolean>((resolve) => {
      settle.current = resolve;
    });
    pending.current = promise;
    setOpen(true);
    return promise;
  }, [queryClient]);

  const onResolve = useCallback(
    (grant: Schemas["StepUpGrant"] | null): void => {
      setOpen(false);
      if (grant) toast({ kind: "success", message: t("stepUp.grantedToast", { time: formatTime(grant.expires_at) }) });
      settle.current?.(grant !== null);
      settle.current = null;
      pending.current = null;
    },
    [t, toast],
  );

  const ensureStepUp = useCallback(async (): Promise<boolean> => {
    const me = queryClient.getQueryData<Schemas["CurrentUser"]>(ME_KEY);
    if (isStepUpActive(me?.step_up_expires_at)) return true;
    return prompt();
  }, [queryClient, prompt]);

  const withStepUp = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T> => {
      try {
        return await action();
      } catch (error) {
        if (!hasCode(error, STEP_UP_REQUIRED)) throw error;
        if (!(await prompt())) throw error;
        return action();
      }
    },
    [prompt],
  );

  const api = useMemo<StepUpApi>(() => ({ ensureStepUp, withStepUp }), [ensureStepUp, withStepUp]);

  return (
    <StepUpContext.Provider value={api}>
      {children}
      <StepUpDialog open={open} twoFactorEnabled={twoFactorEnabled} onResolve={onResolve} />
    </StepUpContext.Provider>
  );
}
