import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DataTable } from "../../../components/DataTable";
import { ConfirmDialog } from "../../../components/Dialog";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { useToast } from "../../../components/Toast";
import { useSplitCreative } from "../api";
import { errorTitle } from "../errors";

import { CreativeThumb } from "./CreativeThumb";
import { PlatformTag } from "./PlatformTag";
import { MoreMediaButton, useShortList } from "./ShortList";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

type Media = Schemas["PlatformMedia"];

interface MediaPanelProps {
  creativeId: string;
  media: readonly Media[];
  canSplit: boolean;
  // Shows only this many media, newest first, with a button for the rest. Without it every media is listed.
  limit?: number | undefined;
}

export function MediaPanel({ creativeId, media, canSplit, limit }: MediaPanelProps) {
  const { t } = useTranslation("creatives");
  const { toast } = useToast();
  const split = useSplitCreative(creativeId);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);

  const { shown, extra, expanded, setExpanded } = useShortList(media, limit);

  const ids = new Set(media.map((item) => item.id));
  const chosen = [...selected].filter((id) => ids.has(id));
  const canSubmit = chosen.length > 0 && chosen.length < media.length;

  // One column: the panel sits in the narrow media column, where a second column for the link source gets clipped.
  const columns: DataTableColumn<Media>[] = [
    {
      id: "media",
      header: t("media.ref"),
      grow: true,
      cell: (row) => (
        <span className="inline-flex min-w-0 items-center gap-2">
          <CreativeThumb src={row.thumbnail_url} size="sm" />
          <span className="flex min-w-0 flex-col">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <PlatformTag platform={row.platform} className="text-caption" />
              <span className="num !text-left truncate text-caption font-normal text-foreground-muted">
                {row.external_ref}
              </span>
            </span>
            <span className="truncate text-caption font-normal text-foreground-muted">
              {t(`media.linkSource.${row.link_source}`)} ·{" "}
              {t("media.linkConfidence", { value: Number(row.link_confidence).toFixed(2) })}
            </span>
          </span>
        </span>
      ),
    },
  ];

  // A media the short list hides again must not stay selected out of sight.
  const toggleAll = (): void => {
    if (expanded) {
      const visible = new Set(media.slice(0, limit).map((item) => item.id));
      setSelected(new Set(chosen.filter((id) => visible.has(id))));
    }
    setExpanded(!expanded);
  };

  const confirm = (): void => {
    split.mutate(chosen, {
      onSuccess: () => {
        toast({ message: t("media.success", { count: chosen.length }), kind: "success" });
        setSelected(new Set());
        setConfirming(false);
      },
    });
  };

  return (
    <Panel
      title={t("media.title")}
      headingLevel={2}
      bodyClassName="p-0"
      actions={
        canSplit ? (
          <Button
            variant="secondary"
            disabled={!canSubmit}
            title={t("media.splitHint")}
            onClick={() => {
              split.reset();
              setConfirming(true);
            }}
          >
            {t("media.splitSelected", { count: chosen.length })}
          </Button>
        ) : undefined
      }
    >
      <DataTable
        caption={t("media.caption")}
        columns={columns}
        rows={shown}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.external_ref}
        selection={canSplit ? { selectedIds: selected, onChange: setSelected } : undefined}
        emptyState={<EmptyState title={t("media.empty")} />}
        className="[&>div]:max-h-none"
      />
      {extra === 0 ? null : (
        <div className="border-t border-border px-1 py-1">
          <MoreMediaButton extra={extra} expanded={expanded} onToggle={toggleAll} />
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("media.confirmTitle")}
        description={
          split.isError
            ? `${t("media.confirmDescription", { count: chosen.length })} ${errorTitle(t, split.error)}`
            : t("media.confirmDescription", { count: chosen.length })
        }
        confirmLabel={t("media.split")}
        loading={split.isPending}
        onConfirm={confirm}
      />
    </Panel>
  );
}
