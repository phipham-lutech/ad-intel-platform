import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { DEFAULT_FILTERS, resolveRange } from "../components/filters";

import type { FilterState } from "../components/filters";
import type {
  AppsResponse,
  CampaignListResponse,
  CampaignSortKey,
  ErrorResponse,
  LabelValue,
  MeResponse,
  OverviewResponse,
} from "./mocks/contract";
import type { UseQueryResult } from "@tanstack/react-query";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number) {
    super(code);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

const isErrorResponse = (value: unknown): value is ErrorResponse =>
  typeof value === "object" && value !== null && "code" in value && typeof value.code === "string";

const request = async (path: string, headers: Record<string, string> = {}): Promise<unknown> => {
  const response = await fetch(path, { headers: { accept: "application/json", ...headers } });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(isErrorResponse(body) ? body.code : "UNKNOWN_ERROR", response.status);
  }
  return body;
};

const filterParams = (filters: FilterState): URLSearchParams => {
  const params = new URLSearchParams();
  if (filters.app !== DEFAULT_FILTERS.app) params.set("app", filters.app);
  if (filters.os !== DEFAULT_FILTERS.os) params.set("os", filters.os);
  if (filters.platform !== DEFAULT_FILTERS.platform) params.set("platform", filters.platform);
  return params;
};

const toQuery = (params: URLSearchParams): string => {
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
};

export interface CampaignQueryOptions {
  label?: LabelValue | undefined;
  sort?: CampaignSortKey | undefined;
  dir?: "asc" | "desc" | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
  forceError?: boolean | undefined;
  delayMs?: number | undefined;
}

export const buildCampaignQuery = (filters: FilterState, options: CampaignQueryOptions): string => {
  const params = filterParams(filters);
  if (options.label) params.set("label", options.label);
  if (options.sort) params.set("sort", options.sort);
  if (options.dir) params.set("dir", options.dir);
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  return toQuery(params);
};

export const buildOverviewQuery = (filters: FilterState, now?: Date): string => {
  const params = filterParams(filters);
  const window = resolveRange(filters.range, now);
  params.set("from", window.from);
  params.set("to", window.to);
  return toQuery(params);
};

const simulation = (options: {
  forceError?: boolean | undefined;
  delayMs?: number | undefined;
}): Record<string, string> => {
  const headers: Record<string, string> = {};
  if (options.forceError) headers["x-mock-error"] = "1";
  if (options.delayMs !== undefined) headers["x-mock-delay"] = String(options.delayMs);
  return headers;
};

export const useMe = (): UseQueryResult<MeResponse, ApiError> =>
  useQuery<MeResponse, ApiError>({
    queryKey: ["me"],
    queryFn: async () => (await request("/api/v1/auth/me")) as MeResponse,
    staleTime: 5 * 60_000,
  });

export const useApps = (): UseQueryResult<AppsResponse, ApiError> =>
  useQuery<AppsResponse, ApiError>({
    queryKey: ["apps"],
    queryFn: async () => (await request("/api/v1/apps")) as AppsResponse,
    staleTime: 5 * 60_000,
  });

export const useOverview = (filters: FilterState): UseQueryResult<OverviewResponse, ApiError> =>
  useQuery<OverviewResponse, ApiError>({
    queryKey: ["overview", filters],
    queryFn: async () => (await request(`/api/v1/overview${buildOverviewQuery(filters)}`)) as OverviewResponse,
    placeholderData: keepPreviousData,
  });

export const useCampaigns = (
  filters: FilterState,
  options: CampaignQueryOptions = {},
): UseQueryResult<CampaignListResponse, ApiError> =>
  useQuery<CampaignListResponse, ApiError>({
    queryKey: ["campaigns", filters, options],
    queryFn: async () =>
      (await request(
        `/api/v1/campaigns${buildCampaignQuery(filters, options)}`,
        simulation(options),
      )) as CampaignListResponse,
    placeholderData: keepPreviousData,
  });
