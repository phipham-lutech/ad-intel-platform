import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getClient, unwrap } from "../../app/api";
import { DEFAULT_FILTERS, filterWindow } from "../../components/filters";

import type { ApiClient, ApiError, Schemas } from "../../api/client";
import type { DateWindow, FilterState } from "../../components/filters";
import type { CreativeDetail, CreativePage, CreativeSummary, DailyReport } from "./contract";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

type Detail = Schemas["CreativeDetail"];

export interface CreativeQueryOptions {
  label?: Schemas["Label"] | undefined;
  q?: string | undefined;
  attribute?: string | undefined;
  attributeValue?: string | undefined;
  missingAttributes?: boolean | undefined;
  sort?: Schemas["CreativeSort"] | undefined;
  order?: Schemas["SortOrder"] | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

interface CreativeQuery {
  from: string;
  to: string;
  app_id?: string;
  os?: Schemas["Os"];
  platform?: string;
  label?: Schemas["Label"];
  q?: string;
  attribute?: string;
  attribute_value?: string;
  missing_attributes?: boolean;
  sort?: Schemas["CreativeSort"];
  order?: Schemas["SortOrder"];
  cursor?: string;
  limit?: number;
}

export const buildCreativeQuery = (filters: FilterState, options: CreativeQueryOptions, now?: Date): CreativeQuery => {
  const text = options.q?.trim() ?? "";
  const attribute = options.attribute ?? "";
  const attributeValue = options.attributeValue?.trim() ?? "";
  return {
    ...filterWindow(filters, now),
    ...(filters.os === "all" ? {} : { os: filters.os }),
    ...(filters.platform === DEFAULT_FILTERS.platform ? {} : { platform: filters.platform }),
    ...(filters.app === DEFAULT_FILTERS.app ? {} : { app_id: filters.app }),
    ...(options.label === undefined ? {} : { label: options.label }),
    ...(text === "" ? {} : { q: text }),
    ...(attribute === "" ? {} : { attribute }),
    ...(attribute === "" || attributeValue === "" ? {} : { attribute_value: attributeValue }),
    ...(options.missingAttributes === true ? { missing_attributes: true } : {}),
    ...(options.sort === undefined ? {} : { sort: options.sort }),
    ...(options.order === undefined ? {} : { order: options.order }),
    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  };
};

export const useCreatives = (
  filters: FilterState,
  options: CreativeQueryOptions = {},
): UseQueryResult<CreativePage, ApiError> =>
  useQuery<CreativePage, ApiError>({
    queryKey: ["creatives", "list", filters, options],
    queryFn: async () =>
      unwrap(await getClient().GET("/creatives", { params: { query: buildCreativeQuery(filters, options) } })),
    placeholderData: keepPreviousData,
  });

export const useCreativeSummary = (filters: FilterState): UseQueryResult<CreativeSummary, ApiError> =>
  useQuery<CreativeSummary, ApiError>({
    queryKey: ["creatives", "summary", filters],
    queryFn: async () =>
      unwrap(await getClient().GET("/creatives/summary", { params: { query: buildCreativeQuery(filters, {}) } })),
    placeholderData: keepPreviousData,
  });

export const useCreative = (id: string, window: DateWindow): UseQueryResult<CreativeDetail, ApiError> =>
  useQuery<CreativeDetail, ApiError>({
    queryKey: ["creatives", "detail", id, window.from, window.to],
    queryFn: async () => unwrap(await getClient().GET("/creatives/{id}", { params: { path: { id }, query: window } })),
  });

export const useCreativeDaily = (id: string, window: DateWindow): UseQueryResult<DailyReport, ApiError> =>
  useQuery<DailyReport, ApiError>({
    queryKey: ["creatives", "daily", id, window.from, window.to],
    queryFn: async () =>
      unwrap(await getClient().GET("/creatives/{id}/daily", { params: { path: { id }, query: window } })),
  });

const useCreativeMutation = <V>(
  run: (client: ApiClient, variables: V) => Promise<Detail>,
): UseMutationResult<Detail, ApiError, V> => {
  const queryClient = useQueryClient();
  return useMutation<Detail, ApiError, V>({
    mutationFn: (variables) => run(getClient(), variables),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["creatives"] });
    },
  });
};

export const useUpdateAttributes = (
  id: string,
): UseMutationResult<Detail, ApiError, Schemas["AttributeAssignment"][]> =>
  useCreativeMutation(async (client, attributes) =>
    unwrap(
      await client.PUT("/creatives/{id}/attributes", {
        params: { path: { id } },
        body: { attributes },
      }),
    ),
  );

export const useMergeCreatives = (): UseMutationResult<Detail, ApiError, Schemas["CreativeMergeRequest"]> =>
  useCreativeMutation(async (client, body) => unwrap(await client.POST("/creatives/merge", { body })));

export const useSplitCreative = (id: string): UseMutationResult<Detail, ApiError, string[]> =>
  useCreativeMutation(async (client, platformMediaIds) =>
    unwrap(
      await client.POST("/creatives/{id}/split", {
        params: { path: { id } },
        body: { platform_media_ids: platformMediaIds },
      }),
    ),
  );
