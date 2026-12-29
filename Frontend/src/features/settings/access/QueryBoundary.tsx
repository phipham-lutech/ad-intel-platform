import { useTranslation } from "react-i18next";

import { ErrorState } from "../../../components/ErrorState";
import { Skeleton } from "../../../components/Skeleton";

import { errorCodeOf } from "./errors";

import type { ApiError } from "../../../api/client";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";

export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  const { t } = useTranslation("common");
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      <span role="status" className="sr-only">
        {t("state.loading")}
      </span>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-control w-full" />
      ))}
    </div>
  );
}

interface QueryBoundaryProps<T> {
  query: UseQueryResult<T, ApiError>;
  rows?: number;
  children: (data: T) => ReactNode;
}

export function QueryBoundary<T>({ query, rows, children }: QueryBoundaryProps<T>) {
  if (query.isPending) return <LoadingBlock {...(rows === undefined ? {} : { rows })} />;
  if (query.isError) {
    return (
      <ErrorState
        code={errorCodeOf(query.error)}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  return <>{children(query.data)}</>;
}
