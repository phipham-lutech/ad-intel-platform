import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError, useMe } from "../../../../app/api";
import { Button } from "../../../../components/Button";
import { Dialog } from "../../../../components/Dialog";

import { getApi } from "./client";
import { TextField } from "./fields";
import { unwrap } from "./http";

import type { Schemas } from "../../../../api/client";
import type { ReactNode } from "react";

export const STEP_UP_REQUIRED = "STEP_UP_REQUIRED";

export class StepUpCancelled extends Error {
  constructor() {
    super("STEP_UP_CANCELLED");
    this.name = "StepUpCancelled";
  }
}

interface Waiter {
  resolve: () => void;
  reject: (error: Error) => void;
}

interface StepUpDialogProps {
  open: boolean;
  needsTotp: boolean;
  onGranted: (grant: Schemas["StepUpGrant"]) => void;
  onCancel: () => void;
}

function StepUpDialog({ open, needsTotp, onGranted, onCancel }: StepUpDialogProps) {
  const { t } = useTranslation("settingsCommon");
  const formId = useId();
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  const reset = (): void => {
    setPassword("");
    setTotp("");
    setFailed(false);
  };

  const submit = async (): Promise<void> => {
    if (password === "" && totp === "") {
      setFailed(true);
      return;
    }
    setPending(true);
    setFailed(false);
    try {
      const result = await getApi().POST("/auth/step-up", {
        body: { ...(password === "" ? {} : { password }), ...(totp === "" ? {} : { totp_code: totp }) },
      });
      onGranted(unwrap(result));
      reset();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        reset();
        onCancel();
      }}
      title={t("stepUp.title")}
      description={t("stepUp.description")}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {t("stepUp.cancel")}
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {t("stepUp.confirm")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <TextField
          label={t("stepUp.password")}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          error={failed ? t("stepUp.failed") : undefined}
        />
        {needsTotp ? (
          <TextField
            label={t("stepUp.totp")}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={totp}
            onChange={setTotp}
          />
        ) : null}
      </form>
    </Dialog>
  );
}

export interface StepUpApi {
  run: <T>(action: () => Promise<T>, options?: { eager?: boolean }) => Promise<T>;
  dialog: ReactNode;
}

export const useStepUp = (): StepUpApi => {
  const queryClient = useQueryClient();
  const me = useMe();
  const [open, setOpen] = useState(false);
  const waiter = useRef<Waiter | null>(null);

  const hasGrant = useCallback((): boolean => {
    const expiry = queryClient.getQueryData<Schemas["CurrentUser"]>(["me"])?.step_up_expires_at;
    return expiry !== null && expiry !== undefined && Date.parse(expiry) > Date.now();
  }, [queryClient]);

  const request = useCallback(
    () =>
      new Promise<void>((resolve, reject) => {
        waiter.current = { resolve, reject };
        setOpen(true);
      }),
    [],
  );

  const run = useCallback(
    async <T,>(action: () => Promise<T>, options: { eager?: boolean } = {}): Promise<T> => {
      if ((options.eager ?? true) && !hasGrant()) await request();
      try {
        return await action();
      } catch (error) {
        if (error instanceof ApiError && error.code === STEP_UP_REQUIRED) {
          await request();
          return await action();
        }
        throw error;
      }
    },
    [hasGrant, request],
  );

  const onGranted = (grant: Schemas["StepUpGrant"]): void => {
    queryClient.setQueryData<Schemas["CurrentUser"]>(["me"], (current) =>
      current ? { ...current, step_up_expires_at: grant.expires_at } : current,
    );
    const pending = waiter.current;
    waiter.current = null;
    setOpen(false);
    pending?.resolve();
  };

  const onCancel = (): void => {
    const pending = waiter.current;
    waiter.current = null;
    setOpen(false);
    pending?.reject(new StepUpCancelled());
  };

  const dialog = (
    <StepUpDialog
      open={open}
      needsTotp={me.data?.two_factor_enabled ?? false}
      onGranted={onGranted}
      onCancel={onCancel}
    />
  );
  return { run, dialog };
};
