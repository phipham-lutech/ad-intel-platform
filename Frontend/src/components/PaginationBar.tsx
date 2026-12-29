import { ChevronLeft, ChevronRight, ChevronsLeft, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";
import { SelectField } from "./SelectField";

export interface DataTablePageSize {
  value: number;
  options: readonly number[];
  onChange: (size: number) => void;
}

export interface DataTablePagination {
  from: number;
  to: number;
  total?: number | undefined;
  page?: number | undefined;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onFirst?: (() => void) | undefined;
  pageSize?: DataTablePageSize | undefined;
}

interface PaginationBarProps {
  pagination: DataTablePagination;
  busy: boolean;
}

export function PaginationBar({ pagination, busy }: PaginationBarProps) {
  const { t } = useTranslation("components");
  const { from, to, total, page, pageSize, onFirst } = pagination;
  const range = `${String(from)}–${String(to)}${total === undefined ? "" : ` / ${String(total)}`}`;

  return (
    <nav
      aria-label={t("table.pagination")}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-surface px-3 pt-3 text-label font-normal text-foreground-muted sm:sticky sm:bottom-0 sm:z-10 sm:pb-3"
    >
      <span className="inline-flex items-center gap-2">
        {page === undefined ? null : (
          <span className="font-medium text-foreground">{t("table.page", { page: page + 1 })}</span>
        )}
        <span className="num !text-left">{range}</span>
        {busy ? (
          <Loader2
            role="status"
            aria-label={t("table.loadingPage")}
            className="size-3.5 text-foreground-muted motion-safe:animate-spin"
          />
        ) : null}
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2">
        {pageSize ? (
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true">{t("table.rowsPerPage")}</span>
            <SelectField
              label={t("table.pageSize")}
              value={String(pageSize.value)}
              options={pageSize.options.map((size) => ({ value: String(size), label: String(size) }))}
              onChange={(value) => {
                pageSize.onChange(Number(value));
              }}
            />
          </span>
        ) : null}
        <div className="flex items-center gap-1">
          {onFirst ? (
            <Button
              variant="secondary"
              iconOnly
              aria-label={t("table.first")}
              title={t("table.first")}
              disabled={busy || !pagination.hasPrevious}
              onClick={onFirst}
            >
              <ChevronsLeft aria-hidden="true" className="size-4" />
            </Button>
          ) : null}
          <Button
            variant="secondary"
            className="pr-3 pl-2"
            disabled={busy || !pagination.hasPrevious}
            onClick={pagination.onPrevious}
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
            {t("table.previous")}
          </Button>
          <Button
            variant="secondary"
            className="pr-2 pl-3"
            disabled={busy || !pagination.hasNext}
            onClick={pagination.onNext}
          >
            {t("table.next")}
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </div>
    </nav>
  );
}
