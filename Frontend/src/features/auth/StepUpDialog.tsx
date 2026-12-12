import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";

import { useStepUp } from "./api";
import { CodeField, isCompleteCode } from "./components/CodeField";
import { FormAlert } from "./components/FormAlert";
import { TextField } from "./components/TextField";
import { translateError } from "./errors";

import type { Schemas } from "../../api/client";
import type { SubmitEvent } from "react";

type Method = "totp" | "password";

interface StepUpDialogProps {
  open: boolean;
  twoFactorEnabled: boolean;
  onResolve: (grant: Schemas["StepUpGrant"] | null) => void;
}

interface StepUpFormProps {
  twoFactorEnabled: boolean;
  onResolve: (grant: Schemas["StepUpGrant"] | null) => void;
}

function StepUpForm({ twoFactorEnabled, onResolve }: StepUpFormProps) {
  const { t } = useTranslation("auth");
  const stepUp = useStepUp();
  const [method, setMethod] = useState<Method>(twoFactorEnabled ? "totp" : "password");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | undefined>(undefined);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      formRef.current?.querySelector("input")?.focus();
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [method]);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setFormError(undefined);
    if (method === "totp" && !isCompleteCode(code)) {
      setFieldError(t("validation.codeInvalid"));
      return;
    }
    if (method === "password" && password === "") {
      setFieldError(t("validation.passwordRequired"));
      return;
    }
    setFieldError(undefined);
    stepUp.mutate(method === "totp" ? { totpCode: code } : { password }, {
      onSuccess: (grant) => {
        onResolve(grant);
      },
      onError: (error) => {
        setFormError(translateError(t, error));
        setCode("");
        setPassword("");
      },
    });
  };

  const switchMethod = (): void => {
    setMethod((current) => (current === "totp" ? "password" : "totp"));
    setFieldError(undefined);
    setFormError(undefined);
  };

  return (
    <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-3">
      {formError ? <FormAlert message={formError} /> : null}
      {method === "totp" ? (
        <CodeField
          key="totp"
          label={t("stepUp.totpLabel")}
          value={code}
          onChange={setCode}
          error={fieldError}
          disabled={stepUp.isPending}
        />
      ) : (
        <TextField
          key="password"
          label={t("stepUp.passwordLabel")}
          type="password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
          error={fieldError}
          disabled={stepUp.isPending}
          autoComplete="current-password"
          revealable
        />
      )}
      {twoFactorEnabled ? (
        <Button variant="ghost" onClick={switchMethod} disabled={stepUp.isPending} className="self-start">
          {method === "totp" ? t("stepUp.usePassword") : t("stepUp.useTotp")}
        </Button>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            onResolve(null);
          }}
        >
          {t("stepUp.cancel")}
        </Button>
        <Button type="submit" loading={stepUp.isPending}>
          {t("stepUp.confirm")}
        </Button>
      </div>
    </form>
  );
}

export function StepUpDialog({ open, twoFactorEnabled, onResolve }: StepUpDialogProps) {
  const { t } = useTranslation("auth");
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onResolve(null);
      }}
      title={t("stepUp.title")}
      description={t("stepUp.description")}
    >
      <StepUpForm twoFactorEnabled={twoFactorEnabled} onResolve={onResolve} />
    </Dialog>
  );
}
