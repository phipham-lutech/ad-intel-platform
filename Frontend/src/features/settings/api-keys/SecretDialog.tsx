import { Copy } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { Dialog } from "../../../components/Dialog";

interface SecretDialogProps {
  secret: string | null;
  onClose: () => void;
}

export function SecretDialog({ secret, onClose }: SecretDialogProps) {
  const { t } = useTranslation("settingsAccess");
  const [copied, setCopied] = useState(false);

  const copy = (): void => {
    if (secret === null) return;
    void navigator.clipboard.writeText(secret).then(
      () => {
        setCopied(true);
      },
      () => undefined,
    );
  };

  return (
    <Dialog
      open={secret !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
      title={t("apiKeys.secretTitle")}
      description={t("apiKeys.secretNotice")}
      footer={<Button onClick={onClose}>{t("action.close")}</Button>}
    >
      <div className="flex flex-col gap-1">
        <span id="api-key-secret-label" className="text-label text-foreground-muted">
          {t("apiKeys.secretLabel")}
        </span>
        <div className="flex items-center gap-2">
          <code
            aria-labelledby="api-key-secret-label"
            className={cn(
              "min-w-0 flex-1 rounded-control bg-surface-muted px-2.5",
              "py-1.5 font-mono text-label break-all select-all",
            )}
          >
            {secret ?? ""}
          </code>
          <Button variant="secondary" onClick={copy}>
            <Copy aria-hidden="true" className="size-4" />
            {copied ? t("action.copied") : t("action.copy")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
