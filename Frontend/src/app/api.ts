import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { API_BASE_PATH, ApiError, createApiClient, toApiError } from "../api/client";
import { DEFAULT_FILTERS, filterWindow } from "../components/filters";

import type { ApiClient, Schemas } from "../api/client";
import type { FilterState } from "../components/filters";
import type { UseQueryResult } from "@tanstack/react-query";

export { ApiError };

let shared: ApiClient | undefined;

export const getClient = (): ApiClient => {
  shared ??= createApiClient({ baseUrl: `${globalThis.location.origin}${API_BASE_PATH}` });
  return shared;
};

export interface CampaignQueryOptions {
  label?: Schemas["Label"] | undefined;
  sort?: Schemas["CampaignSort"] | undefined;
  order?: Schemas["SortOrder"] | undefined;
  cursor?: string | undefined;
  q?: string | undefined;
  limit?: number | undefined;
  forceError?: boolean | undefined;
  delayMs?: number | undefined;
}

type CampaignQuery = {
  from: string;
  to: string;
  app_id?: string;
  os?: Schemas["Os"];
  platform?: string;
  label?: Schemas["Label"];
  sort?: Schemas["CampaignSort"];
  order?: Schemas["SortOrder"];
  cursor?: string;
  q?: string;
  limit?: number;
};

type OverviewQuery = Pick<CampaignQuery, "from" | "to" | "os" | "platform"> & { app?: string };

const scope = (filters: FilterState): { os?: Schemas["Os"]; platform?: string } => {
  const out: { os?: Schemas["Os"]; platform?: string } = {};
  if (filters.os !== "all") out.os = filters.os;
  if (filters.platform !== DEFAULT_FILTERS.platform) out.platform = filters.platform;
  return out;
};

export const buildCampaignQuery = (filters: FilterState, options: CampaignQueryOptions, now?: Date): CampaignQuery => ({
  ...filterWindow(filters, now),
  ...scope(filters),
  ...(filters.app === DEFAULT_FILTERS.app ? {} : { app_id: filters.app }),
  ...(options.label === undefined ? {} : { label: options.label }),
  ...(options.sort === undefined ? {} : { sort: options.sort }),
  ...(options.order === undefined ? {} : { order: options.order }),
  ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
  ...(options.q === undefined || options.q === "" ? {} : { q: options.q }),
  ...(options.limit === undefined ? {} : { limit: options.limit }),
});

export const buildOverviewQuery = (filters: FilterState, now?: Date): OverviewQuery => ({
  ...filterWindow(filters, now),
  ...scope(filters),
  ...(filters.app === DEFAULT_FILTERS.app ? {} : { app: filters.app }),
});

const simulation = (options: Pick<CampaignQueryOptions, "forceError" | "delayMs">): Record<string, string> => ({
  ...(options.forceError ? { "x-mock-error": "1" } : {}),
  ...(options.delayMs === undefined ? {} : { "x-mock-delay": String(options.delayMs) }),
});

export const unwrap = <T>(result: { data?: T | undefined; error?: unknown; response: Response }): T => {
  if (result.data === undefined) throw toApiError(result.error, result.response.status);
  return result.data;
};

export const useMe = (): UseQueryResult<Schemas["CurrentUser"], ApiError> =>
  useQuery<Schemas["CurrentUser"], ApiError>({
    queryKey: ["me"],
    queryFn: async () => unwrap(await getClient().GET("/auth/me")).user,
    staleTime: 5 * 60_000,
    retryOnMount: false,
  });

const APP_PAGE_LIMIT = 200;

// Every App in the App Scope, not only the first page: an App missing here cannot be picked in a filter.
export const fetchApps = async (): Promise<Schemas["App"][]> => {
  const items: Schemas["App"][] = [];
  let cursor: string | undefined;
  do {
    const query = { limit: APP_PAGE_LIMIT, ...(cursor === undefined ? {} : { cursor }) };
    const page = unwrap(await getClient().GET("/apps", { params: { query } }));
    items.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor !== undefined);
  return items;
};

export const useApps = (): UseQueryResult<Schemas["App"][], ApiError> =>
  useQuery<Schemas["App"][], ApiError>({
    queryKey: ["apps"],
    queryFn: fetchApps,
    staleTime: 5 * 60_000,
  });

export const useOverview = (filters: FilterState): UseQueryResult<Schemas["Overview"], ApiError> =>
  useQuery<Schemas["Overview"], ApiError>({
    queryKey: ["overview", filters],
    queryFn: async () => unwrap(await getClient().GET("/overview", { params: { query: buildOverviewQuery(filters) } })),
    placeholderData: keepPreviousData,
  });

export const useCampaigns = (
  filters: FilterState,
  options: CampaignQueryOptions = {},
): UseQueryResult<Schemas["CampaignPage"], ApiError> =>
  useQuery<Schemas["CampaignPage"], ApiError>({
    queryKey: ["campaigns", filters, options],
    queryFn: async () =>
      unwrap(
        await getClient().GET("/campaigns", {
          params: { query: buildCampaignQuery(filters, options) },
          headers: simulation(options),
        }),
      ),
    placeholderData: keepPreviousData,
  });
