import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { filterWindow, parseFilters } from "../../components/filters";
import { PageHeader } from "../../components/PageHeader";

import { useCreative } from "./api";
import { CreativeDetailContent, creativeMeta, CreativeDetailSkeleton } from "./detail/CreativeDetailContent";
import { errorCodeOf, errorTitle } from "./errors";

export function CreativeDetailPage() {
  const { t } = useTranslation("creatives");
  const { creativeId } = useParams({ strict: false });
  const search: Record<string, unknown> = useSearch({ strict: false });
  const filters = parseFilters(search);
  const range = filterWindow(filters);
  const id = creativeId ?? "";
  const query = useCreative(id, range);
  const creative = query.data;

  const back = (
    <Link
      to="/creatives"
      search={(previous) => previous}
      aria-label={t("detail.backAria")}
      className="inline-flex items-center gap-1 hover:text-foreground"
    >
      <ChevronLeft aria-hidden="true" className="size-3.5" />
      {t("detail.back")}
    </Link>
  );

  if (query.isError) {
    const notFound = errorCodeOf(query.error) === "NOT_FOUND";
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={t(notFound ? "detail.notFound" : "page.title")} breadcrumb={back} />
        {notFound ? (
          <EmptyState title={t("detail.notFound")} description={t("detail.notFoundHint")} />
        ) : (
          <ErrorState
            title={errorTitle(t, query.error)}
            code={errorCodeOf(query.error)}
            onRetry={() => void query.refetch()}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={creative?.display_name ?? t("page.title")}
        breadcrumb={back}
        meta={creative ? creativeMeta(t, creative) : undefined}
      />
      {creative ? (
        <CreativeDetailContent creative={creative} filters={filters} range={range} layout="page" />
      ) : (
        <CreativeDetailSkeleton layout="page" />
      )}
    </div>
  );
}
