import { useRouter, useRouterState } from "@tanstack/react-router";
import { Lock, Mail } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";

import { useLogin } from "./api";
import { CodeField, isCompleteCode } from "./components/CodeField";
import { FormAlert } from "./components/FormAlert";
import { LoginLayout } from "./components/LoginLayout";
import { TextField } from "./components/TextField";
import { isTotpNeededAtLogin, isTwoFactorEnrolmentRequired, translateError } from "./errors";
import { postLoginTarget, TWO_FACTOR_PATH } from "./paths";

import type { SubmitEvent } from "react";

type Stage = "credentials" | "code";
type CodeMode = "totp" | "recovery";

const SUBMIT_STYLES =
  "mt-2 h-11 w-full rounded-full border-accent-light bg-accent-light text-body font-semibold text-brand-deep " +
  "hover:border-on-brand-accent-hover hover:bg-on-brand-accent-hover disabled:opacity-70";

const LINK_STYLES = "text-white/70 hover:bg-white/10 hover:text-white";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface FieldErrors {
  email?: string;
  password?: string;
  code?: string;
}

export function LoginPage() {
  const { t } = useTranslation("auth");
  const router = useRouter();
  const redirect = useRouterState({ select: (state) => (state.location.search as Record<string, unknown>).redirect });
  const login = useLogin();
  const [stage, setStage] = useState<Stage>("credentials");
  const [mode, setMode] = useState<CodeMode>("totp");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | undefined>(undefined);
  const codeRef = useRef<HTMLInputElement>(null);

  const validate = (): FieldErrors => {
    const errors: FieldErrors = {};
    if (stage === "credentials") {
      if (email.trim() === "") errors.email = t("validation.emailRequired");
      else if (!EMAIL_PATTERN.test(email.trim())) errors.email = t("validation.emailInvalid");
      if (password === "") errors.password = t("validation.passwordRequired");
    } else if (mode === "totp" && !isCompleteCode(code)) {
      errors.code = t("validation.codeInvalid");
    } else if (mode === "recovery" && recovery.trim() === "") {
      errors.code = t("validation.recoveryRequired");
    }
    return errors;
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const errors = validate();
    setFieldErrors(errors);
    setFormError(undefined);
    if (Object.keys(errors).length > 0) return;
    const second = stage === "code";
    login.mutate(
      {
        email: email.trim(),
        password,
        ...(second && mode === "totp" ? { totpCode: code } : {}),
        ...(second && mode === "recovery" ? { recoveryCode: recovery.trim() } : {}),
      },
      {
        onSuccess: (session) => {
          router.history.replace(postLoginTarget(session.user, redirect));
        },
        onError: (error) => {
          if (stage === "credentials" && isTotpNeededAtLogin(error)) {
            setStage("code");
            return;
          }
          if (isTwoFactorEnrolmentRequired(error)) {
            router.history.replace(TWO_FACTOR_PATH);
            return;
          }
          setFormError(translateError(t, error));
          if (stage === "code") {
            setCode("");
            setRecovery("");
            codeRef.current?.focus();
          }
        },
      },
    );
  };

  const switchMode = (next: CodeMode): void => {
    setMode(next);
    setFieldErrors({});
    setFormError(undefined);
  };

  const goBack = (): void => {
    setStage("credentials");
    setCode("");
    setRecovery("");
    setFieldErrors({});
    setFormError(undefined);
  };

  const inCode = stage === "code";
  const subtitle = inCode
    ? mode === "totp"
      ? t("login.codeSubtitle")
      : t("login.recoverySubtitle")
    : t("login.subtitle");

  return (
    <LoginLayout title={inCode ? t("login.codeTitle") : t("login.title")} subtitle={subtitle}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4" aria-busy={login.isPending || undefined}>
        {formError ? <FormAlert message={formError} tone="inverse" /> : null}
        {inCode ? (
          mode === "totp" ? (
            <CodeField
              key="totp"
              label={t("login.code")}
              value={code}
              onChange={setCode}
              error={fieldErrors.code}
              disabled={login.isPending}
              inputRef={codeRef}
              tone="inverse"
              autoFocus
            />
          ) : (
            <TextField
              key="recovery"
              label={t("login.recoveryCode")}
              value={recovery}
              onChange={(event) => {
                setRecovery(event.target.value);
              }}
              error={fieldErrors.code}
              disabled={login.isPending}
              inputRef={codeRef}
              tone="inverse"
              autoFocus
              mono
              autoComplete="off"
              spellCheck={false}
              placeholder="xxxx-xxxx-xxxx"
            />
          )
        ) : (
          <>
            <TextField
              label={t("login.email")}
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              error={fieldErrors.email}
              disabled={login.isPending}
              autoComplete="username"
              tone="inverse"
              icon={Mail}
              placeholder={t("login.emailPlaceholder")}
              autoFocus
            />
            <TextField
              label={t("login.password")}
              type="password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
              error={fieldErrors.password}
              disabled={login.isPending}
              autoComplete="current-password"
              tone="inverse"
              icon={Lock}
              placeholder={t("login.passwordPlaceholder")}
              revealable
            />
          </>
        )}
        <Button type="submit" loading={login.isPending} className={SUBMIT_STYLES}>
          {inCode ? t("login.verify") : t("login.submit")}
        </Button>
        {inCode ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="ghost"
              className={LINK_STYLES}
              onClick={() => {
                switchMode(mode === "totp" ? "recovery" : "totp");
              }}
              disabled={login.isPending}
            >
              {mode === "totp" ? t("login.useRecovery") : t("login.useTotp")}
            </Button>
            <Button variant="ghost" className={LINK_STYLES} onClick={goBack} disabled={login.isPending}>
              {t("login.back")}
            </Button>
          </div>
        ) : null}
      </form>
    </LoginLayout>
  );
}
