import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { SelectField } from "../../../components/SelectField";

interface MergeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidates: readonly { id: string; name: string }[];
  loading: boolean;
  errorMessage: string | null;
  onConfirm: (targetId: string) => void;
}

export function MergeDialog({ open, onOpenChange, candidates, loading, errorMessage, onConfirm }: MergeDialogProps) {
  const { t } = useTranslation("creatives");
  const { t: tc } = useTranslation("components");
  const [chosen, setChosen] = useState<string | null>(null);
  const target = candidates.find((item) => item.id === chosen)?.id ?? candidates[0]?.id ?? "";
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("merge.title")}
      description={t("merge.description")}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {tc("overlay.cancel")}
          </Button>
          <Button
            loading={loading}
            disabled={target === ""}
            onClick={() => {
              onConfirm(target);
            }}
          >
            {t("merge.confirm")}
          </Button>
        </>
      }
    >
      <SelectField
        label={t("merge.targetLabel")}
        value={target}
        options={candidates.map((item) => ({ value: item.id, label: item.name }))}
        onChange={setChosen}
      />
      {errorMessage ? (
        <p role="alert" className="text-table text-destructive">
          {errorMessage}
        </p>
      ) : null}
    </Dialog>
  );
}
