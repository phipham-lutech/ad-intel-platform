import { useState } from "react";

import { Button } from "../../../components/Button";
import { ConfirmDialog } from "../../../components/Dialog";
import { Panel } from "../../../components/Panel";

import type { ReactNode } from "react";

interface DangerActionProps {
  label: string;
  hint: string;
  confirmTitle: string;
  confirmBody: string;
  destructive?: boolean | undefined;
  disabled?: boolean | undefined;
  onConfirm: () => Promise<void>;
}

export function DangerAction({
  label,
  hint,
  confirmTitle,
  confirmBody,
  destructive = false,
  disabled = false,
  onConfirm,
}: DangerActionProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const confirm = async (): Promise<void> => {
    setBusy(true);
    await onConfirm();
    setBusy(false);
    setOpen(false);
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p className="min-w-0 flex-1 basis-64 text-table text-foreground-muted">{hint}</p>
      <Button
        variant="secondary"
        disabled={disabled}
        className={destructive ? "text-destructive" : undefined}
        onClick={() => {
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={confirmTitle}
        description={confirmBody}
        confirmLabel={label}
        destructive={destructive}
        loading={busy}
        onConfirm={() => {
          void confirm();
        }}
      />
    </div>
  );
}

export function DangerZone({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel title={title} headingLevel={3}>
      <div className="flex flex-col gap-3">{children}</div>
    </Panel>
  );
}
