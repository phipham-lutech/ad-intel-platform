import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { useToast } from "../../../components/Toast";
import { errorMessage, TextField } from "../connections/form-kit";

import { useSaveAdjustToken } from "./api";

import type { Schemas } from "../../../api/client";

const TOKEN_PATTERN = /^[A-Za-z0-9]+$/;

interface AdjustTokenDialogProps {
  app: Schemas["App"];
  onClose: () => void;
}

export function AdjustTokenDialog({ app, onClose }: AdjustTokenDialogProps) {
  const { t } = useTranslation("settingsApps");
  const { t: tc } = useTranslation("settingsCommon");
  const { toast } = useToast();
  const save = useSaveAdjustToken();
  const [token, setToken] = useState(app.adjust_app_token ?? "");
  const [invalid, setInvalid] = useState(false);

  const submit = (): void => {
    const value = token.trim();
    if (!TOKEN_PATTERN.test(value)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    save.mutate(
      { appId: app.id, token: value },
      {
        onSuccess: () => {
          toast({ message: t("adjust.saved"), kind: "success" });
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("adjust.dialogTitle", { name: `${app.name} (${tc(`os.${app.os}`)})` })}
      description={t("adjust.dialogDescription")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc("actions.cancel")}
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            {tc("actions.save")}
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TextField
          label={t("adjust.token")}
          value={token}
          mono
          onChange={setToken}
          error={invalid ? t("adjust.tokenError") : save.isError ? errorMessage(t, save.error) : undefined}
        />
      </form>
    </Dialog>
  );
}
