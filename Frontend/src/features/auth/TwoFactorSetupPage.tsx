import { useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { Copy, Download } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useMe } from "../../app/api";
import { Button } from "../../components/Button";
import { Skeleton } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";

import { ME_KEY, useDisableTwoFactor, useSetupTwoFactor, useSignOut, useVerifyTwoFactor } from "./api";
import { AuthLayout } from "./components/AuthLayout";
import { CodeField, isCompleteCode } from "./components/CodeField";
import { FormAlert } from "./components/FormAlert";
import { RecoveryCodeList } from "./components/RecoveryCodeList";
import { isTwoFactorEnrolmentRequired, translateError } from "./errors";
import { mustSetUpTwoFactor } from "./paths";

import type { Schemas } from "../../api/client";
import type { SubmitEvent } from "react";

const groupSecret = (secret: string): string => secret.replace(/(.{4})/g, "$1 ").trim();

const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

const downloadText = (fileName: string, text: string): void => {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
};

function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation("auth");
  const { toast } = useToast();
  return (
    <Button
      variant="secondary"
      onClick={() => {
        void copyText(text).then((ok) => {
          if (ok) toast({ kind: "success", message: t("twoFactor.scan.copied") });
        });
      }}
    >
      <Copy aria-hidden="true" className="size-4" />
      {label}
    </Button>
  );
}

function IntroStep({ onReady }: { onReady: (setup: Schemas["TwoFactorSetup"]) => void }) {
  const { t } = useTranslation("auth");
  const setup = useSetupTwoFactor();
  return (
    <>
      <p className="text-body text-foreground-muted">{t("twoFactor.intro.body")}</p>
      {setup.isError ? <FormAlert message={translateError(t, setup.error)} /> : null}
      <Button
        loading={setup.isPending}
        className="self-start"
        onClick={() => {
          setup.mutate(undefined, { onSuccess: onReady });
        }}
      >
        {t("twoFactor.intro.start")}
      </Button>
    </>
  );
}

interface ScanStepProps {
  setup: Schemas["TwoFactorSetup"];
  onVerified: (codes: string[]) => void;
}

function ScanStep({ setup, onVerified }: ScanStepProps) {
  const { t } = useTranslation("auth");
  const verify = useVerifyTwoFactor();
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!isCompleteCode(code)) {
      setFieldError(t("validation.codeInvalid"));
      return;
    }
    setFieldError(undefined);
    verify.mutate(code, {
      onSuccess: (result) => {
        queryClient.setQueryData<Schemas["CurrentUser"]>(ME_KEY, (me) =>
          me === undefined ? me : { ...me, two_factor_enabled: true },
        );
        onVerified(result.recovery_codes);
      },
      onError: () => {
        setCode("");
      },
    });
  };

  return (
    <>
      <p className="text-body text-foreground-muted">{t("twoFactor.scan.body")}</p>
      <div className="flex flex-col gap-1">
        <span className="text-label">{t("twoFactor.scan.secret")}</span>
        <code className="rounded-control border border-border bg-surface-muted px-3 py-2 font-mono text-body tracking-wider break-all">
          {groupSecret(setup.secret)}
        </code>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <CopyButton text={setup.secret} label={t("twoFactor.scan.copySecret")} />
          <a
            href={setup.otpauth_url}
            className="text-table font-medium text-primary underline-offset-2 hover:underline"
          >
            {t("twoFactor.scan.openApp")}
          </a>
        </div>
      </div>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {verify.isError ? <FormAlert message={translateError(t, verify.error)} /> : null}
        <CodeField
          label={t("twoFactor.scan.code")}
          value={code}
          onChange={setCode}
          error={fieldError}
          disabled={verify.isPending}
        />
        <Button type="submit" loading={verify.isPending} className="self-start">
          {t("twoFactor.scan.confirm")}
        </Button>
      </form>
    </>
  );
}

function RecoveryStep({ codes, onFinish }: { codes: string[]; onFinish: () => void }) {
  const { t } = useTranslation("auth");
  const [saved, setSaved] = useState(false);
  const text = codes.join("\n");
  return (
    <>
      <p className="text-body text-foreground-muted">{t("twoFactor.recovery.body")}</p>
      <RecoveryCodeList codes={codes} />
      <div className="flex flex-wrap gap-2">
        <CopyButton text={text} label={t("twoFactor.recovery.copyAll")} />
        <Button
          variant="secondary"
          onClick={() => {
            downloadText(t("twoFactor.recovery.fileName"), `${text}\n`);
          }}
        >
          <Download aria-hidden="true" className="size-4" />
          {t("twoFactor.recovery.download")}
        </Button>
      </div>
      <label className="flex items-center gap-2 text-body">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => {
            setSaved(event.target.checked);
          }}
          className="size-4 accent-primary"
        />
        {t("twoFactor.recovery.saved")}
      </label>
      <Button disabled={!saved} onClick={onFinish} className="self-start">
        {t("twoFactor.recovery.finish")}
      </Button>
    </>
  );
}

function EnabledPanel({ required }: { required: boolean }) {
  const { t } = useTranslation("auth");
  const { toast } = useToast();
  const disable = useDisableTwoFactor();
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!isCompleteCode(code)) {
      setFieldError(t("validation.codeInvalid"));
      return;
    }
    setFieldError(undefined);
    disable.mutate(code, {
      onSuccess: () => {
        toast({ kind: "success", message: t("twoFactor.enabled.disabledToast") });
      },
      onError: () => {
        setCode("");
      },
    });
  };

  return (
    <>
      <p className="text-body text-foreground-muted">{t("twoFactor.enabled.body")}</p>
      {required ? (
        <p className="text-table text-foreground-muted">{t("twoFactor.enabled.disableRequired")}</p>
      ) : (
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4 border-t border-border pt-4">
          <div>
            <h2 className="text-section">{t("twoFactor.enabled.disableTitle")}</h2>
            <p className="mt-1 text-table text-foreground-muted">{t("twoFactor.enabled.disableBody")}</p>
          </div>
          {disable.isError ? <FormAlert message={translateError(t, disable.error)} /> : null}
          <CodeField
            label={t("twoFactor.scan.code")}
            value={code}
            onChange={setCode}
            error={fieldError}
            disabled={disable.isPending}
          />
          <Button type="submit" variant="destructive" loading={disable.isPending} className="self-start">
            {t("twoFactor.enabled.disable")}
          </Button>
        </form>
      )}
    </>
  );
}

const ENROLMENT_PENDING = { two_factor_enabled: false, two_factor_required: true } as const;

export function TwoFactorSetupPage() {
  const { t } = useTranslation("auth");
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const me = useMe();
  const { signOut, pending } = useSignOut();
  const [setup, setSetup] = useState<Schemas["TwoFactorSetup"] | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const enrolling = me.isError && isTwoFactorEnrolmentRequired(me.error);
  const user = me.data ?? (enrolling ? ENROLMENT_PENDING : undefined);
  const forced =
    user !== undefined && (mustSetUpTwoFactor(user) || (user.two_factor_required && recoveryCodes !== null));

  const finish = (): void => {
    toast({ kind: "success", message: t("twoFactor.enabled.enabledToast") });
    void queryClient.refetchQueries({ queryKey: ME_KEY }).then(() => {
      router.history.replace("/");
    });
  };

  const body = (() => {
    if (user === undefined) {
      return (
        <div role="status" aria-label={t("gate.loading")} className="flex flex-col gap-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      );
    }
    if (recoveryCodes !== null) return <RecoveryStep codes={recoveryCodes} onFinish={finish} />;
    if (user.two_factor_enabled) return <EnabledPanel required={user.two_factor_required} />;
    if (setup !== null) return <ScanStep setup={setup} onVerified={setRecoveryCodes} />;
    return <IntroStep onReady={setSetup} />;
  })();

  const stepTitle =
    recoveryCodes !== null
      ? t("twoFactor.recovery.title")
      : user?.two_factor_enabled === true
        ? t("twoFactor.enabled.title")
        : setup !== null
          ? t("twoFactor.scan.title")
          : t("twoFactor.intro.title");

  return (
    <AuthLayout title={t("twoFactor.title")} subtitle={t("twoFactor.pageSubtitle")} wide>
      {forced ? (
        <div className="rounded-control border border-warning/30 bg-warning-soft px-3 py-2 text-table text-warning">
          {t("twoFactor.requiredBanner")}
        </div>
      ) : null}
      <h2 className="text-section">{stepTitle}</h2>
      {body}
      <div className="flex items-center justify-between border-t border-border pt-4">
        {forced ? (
          <span />
        ) : (
          <Link to="/" className="text-table font-medium text-primary underline-offset-2 hover:underline">
            {t("twoFactor.backToApp")}
          </Link>
        )}
        <Button variant="ghost" loading={pending} onClick={signOut}>
          {t("twoFactor.logout")}
        </Button>
      </div>
    </AuthLayout>
  );
}
