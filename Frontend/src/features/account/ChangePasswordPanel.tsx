import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/Button";
import { Panel } from "../../components/Panel";
import { useToast } from "../../components/Toast";
import { useChangePassword } from "../auth/api";
import { FormAlert } from "../auth/components/FormAlert";
import { TextField } from "../auth/components/TextField";
import { hasCode, translateError } from "../auth/errors";

import type { SubmitEvent } from "react";

export const MIN_PASSWORD_LENGTH = 12;

interface FieldErrors {
  current?: string;
  next?: string;
  confirm?: string;
}

export function ChangePasswordPanel() {
  const { t } = useTranslation("account");
  const { t: tAuth } = useTranslation("auth");
  const { toast } = useToast();
  const change = useChangePassword();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | undefined>(undefined);

  const validate = (): FieldErrors => {
    const result: FieldErrors = {};
    if (current === "") result.current = t("password.currentRequired");
    if (next.length < MIN_PASSWORD_LENGTH) result.next = t("password.tooShort", { count: MIN_PASSWORD_LENGTH });
    else if (next === current) result.next = t("password.unchanged");
    if (confirm !== next) result.confirm = t("password.mismatch");
    return result;
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const found = validate();
    setErrors(found);
    setFormError(undefined);
    if (Object.keys(found).length > 0) return;
    change.mutate(
      { currentPassword: current, newPassword: next },
      {
        onSuccess: () => {
          setCurrent("");
          setNext("");
          setConfirm("");
          toast({ kind: "success", message: t("password.done") });
        },
        onError: (error) => {
          if (hasCode(error, "CURRENT_PASSWORD_INVALID")) setErrors({ current: t("password.currentInvalid") });
          else if (hasCode(error, "PASSWORD_UNCHANGED")) setErrors({ next: t("password.unchanged") });
          else setFormError(translateError(tAuth, error));
        },
      },
    );
  };

  return (
    <Panel title={t("password.title")}>
      <form
        noValidate
        onSubmit={onSubmit}
        aria-busy={change.isPending || undefined}
        className="flex max-w-md flex-col gap-4"
      >
        <p className="text-table text-foreground-muted">{t("password.body")}</p>
        {formError ? <FormAlert message={formError} /> : null}
        <TextField
          label={t("password.current")}
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(event) => {
            setCurrent(event.target.value);
          }}
          error={errors.current}
          disabled={change.isPending}
          revealable
        />
        <TextField
          label={t("password.next")}
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(event) => {
            setNext(event.target.value);
          }}
          error={errors.next}
          disabled={change.isPending}
          placeholder={t("password.hint", { count: MIN_PASSWORD_LENGTH })}
          revealable
        />
        <TextField
          label={t("password.confirm")}
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => {
            setConfirm(event.target.value);
          }}
          error={errors.confirm}
          disabled={change.isPending}
          revealable
        />
        <Button type="submit" loading={change.isPending} className="self-start">
          {t("password.submit")}
        </Button>
      </form>
    </Panel>
  );
}
