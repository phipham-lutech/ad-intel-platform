import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useMe } from "../../../app/api";
import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { useToast } from "../../../components/Toast";

import { errorCodeOf, errorMessage, StepUpCancelled } from "./errors";
import { TextField } from "./fields";
import { useAccessActions } from "./queries";

import type { SubmitEvent, ReactNode } from "react";

interface Pending {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason: unknown) => void;
}

interface StepUpApi {
  withStepUp: <T>(action: () => Promise<T>) => Promise<T>;
}

const StepUpContext = createContext<StepUpApi | null>(null);

const TOTP_PATTERN = /^[0-9]{6}$/;

export const useStepUp = (): StepUpApi => {
  const api = useContext(StepUpContext);
  if (!api) throw new Error("useStepUp must be used within StepUpProvider");
  return api;
};

function StepUpForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { t } = useTranslation("settingsAccess");
  const me = useMe();
  const actions = useAccessActions();
  const useTotp = me.data?.two_factor_enabled === true;
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const valid = useTotp ? TOTP_PATTERN.test(secret) : secret.length > 0;

  const submit = (event: SubmitEvent): void => {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(undefined);
    actions
      .submitStepUp(useTotp ? { totp_code: secret } : { password: secret })
      .then(onDone)
      .catch((cause: unknown) => {
        setError(errorMessage(t, cause));
        setBusy(false);
      });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3.5">
      {useTotp ? (
        <TextField
          label={t("stepUp.totp")}
          value={secret}
          onChange={setSecret}
          inputMode="numeric"
          maxLength={6}
          placeholder="000000"
          autoComplete="one-time-code"
          autoFocus
          numeric
          error={error}
        />
      ) : (
        <TextField
          label={t("stepUp.password")}
          type="password"
          value={secret}
          onChange={setSecret}
          autoComplete="current-password"
          autoFocus
          error={error}
        />
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t("action.cancel")}
        </Button>
        <Button type="submit" loading={busy} disabled={!valid}>
          {t("stepUp.confirm")}
        </Button>
      </div>
    </form>
  );
}

export function StepUpProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation("settingsAccess");
  const [open, setOpen] = useState(false);
  const pending = useRef<Pending | null>(null);

  const request = useCallback((): Promise<void> => {
    if (pending.current) return pending.current.promise;
    let resolve: () => void = () => undefined;
    let reject: (reason: unknown) => void = () => undefined;
    const promise = new Promise<void>((ok, fail) => {
      resolve = ok;
      reject = fail;
    });
    pending.current = { promise, resolve, reject };
    setOpen(true);
    return promise;
  }, []);

  const settle = useCallback((granted: boolean): void => {
    const current = pending.current;
    pending.current = null;
    setOpen(false);
    if (granted) current?.resolve();
    else current?.reject(new StepUpCancelled());
  }, []);

  const api = useMemo<StepUpApi>(
    () => ({
      withStepUp: async <T,>(action: () => Promise<T>): Promise<T> => {
        try {
          return await action();
        } catch (error) {
          if (errorCodeOf(error) !== "STEP_UP_REQUIRED") throw error;
          await request();
          return action();
        }
      },
    }),
    [request],
  );

  return (
    <StepUpContext.Provider value={api}>
      {children}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) settle(false);
        }}
        title={t("stepUp.title")}
      >
        <StepUpForm
          onDone={() => {
            settle(true);
          }}
          onCancel={() => {
            settle(false);
          }}
        />
      </Dialog>
    </StepUpContext.Provider>
  );
}

export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

export const useRunAction = (): (<T>(
  action: () => Promise<T>,
  successMessage?: string,
) => Promise<ActionResult<T>>) => {
  const { withStepUp } = useStepUp();
  const { toast } = useToast();
  const { t } = useTranslation("settingsAccess");
  return useCallback(
    async <T,>(action: () => Promise<T>, successMessage?: string): Promise<ActionResult<T>> => {
      try {
        const value = await withStepUp(action);
        if (successMessage !== undefined) toast({ message: successMessage, kind: "success" });
        return { ok: true, value };
      } catch (error) {
        if (!(error instanceof StepUpCancelled)) toast({ message: errorMessage(t, error), kind: "error" });
        return { ok: false, error };
      }
    },
    [withStepUp, toast, t],
  );
};
