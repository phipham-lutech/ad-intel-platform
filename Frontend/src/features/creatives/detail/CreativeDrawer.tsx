import { Link } from "@tanstack/react-router";
import { Maximize2 } from "lucide-react";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import { Drawer } from "../../../components/Drawer";
import { EmptyState } from "../../../components/EmptyState";
import { ErrorState } from "../../../components/ErrorState";
import { filterWindow, formatRangeCaption } from "../../../components/filters";
import { Skeleton } from "../../../components/Skeleton";
import { useCreative } from "../api";
import { errorCodeOf, errorTitle } from "../errors";

import { CreativeDetailContent, creativeMeta, CreativeDetailSkeleton } from "./CreativeDetailContent";

import type { FilterState } from "../../../components/filters";
import type { ReactNode } from "react";

interface CreativeDrawerProps {
  creativeId: string;
  filters: FilterState;
  open: boolean;
  onClose: () => void;
}

export function CreativeDrawer({ creativeId, filters, open, onClose }: CreativeDrawerProps) {
  const { t } = useTranslation("creatives");
  const range = filterWindow(filters);
  const query = useCreative(creativeId, range);
  const creative = query.data;
  const notFound = errorCodeOf(query.error) === "NOT_FOUND";

  let subheader: ReactNode = <Skeleton className="h-5 w-2/3" />;
  if (query.isError) subheader = undefined;
  else if (creative !== undefined) {
    subheader = (
      <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label font-normal text-foreground-muted">
        {[
          ...creativeMeta(t, creative),
          <span key="range" className="num">
            {t("detail.range", { range: formatRangeCaption(range) })}
          </span>,
        ].map((item, index) => (item === null ? <Fragment key={index} /> : <li key={index}>{item}</li>))}
      </ul>
    );
  }

  let body: ReactNode = <CreativeDetailSkeleton layout="drawer" />;
  if (notFound) body = <EmptyState title={t("detail.notFound")} description={t("detail.notFoundHint")} />;
  else if (query.isError) {
    body = (
      <ErrorState
        title={errorTitle(t, query.error)}
        code={errorCodeOf(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (creative !== undefined) {
    body = <CreativeDetailContent creative={creative} filters={filters} range={range} layout="drawer" />;
  }

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={creative?.display_name ?? t("detail.loadingTitle")}
      size="wide"
      focusContentOnOpen
      subheader={subheader}
      actions={
        notFound ? undefined : (
          <Link
            to="/creatives/$creativeId"
            params={{ creativeId }}
            search={(previous) => previous}
            aria-label={t("detail.openFull")}
            className="inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-table font-medium text-primary hover:bg-primary-soft"
          >
            <Maximize2 aria-hidden="true" className="size-3.5" />
            <span className="hidden md:inline">{t("detail.openFull")}</span>
          </Link>
        )
      }
    >
      {body}
    </Drawer>
  );
}
