import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";

import { accessClient, ensureOk, unwrap } from "./client";

import type { ApiError, Schemas } from "../../../api/client";
import type { UseQueryResult } from "@tanstack/react-query";

export const PAGE_SIZE = 25;
const ROOT_KEY = "access";
const LOOKUP_LIMIT = 200;

export const useUsers = (q: string, cursor: string | undefined): UseQueryResult<Schemas["UserPage"], ApiError> =>
  useQuery<Schemas["UserPage"], ApiError>({
    queryKey: [ROOT_KEY, "users", q, cursor ?? null],
    queryFn: async () =>
      unwrap(
        await accessClient().GET("/users", {
          params: {
            query: { limit: PAGE_SIZE, ...(q === "" ? {} : { q }), ...(cursor === undefined ? {} : { cursor }) },
          },
        }),
      ),
    placeholderData: keepPreviousData,
  });

export const useUserLookup = (): UseQueryResult<Schemas["User"][], ApiError> =>
  useQuery<Schemas["User"][], ApiError>({
    queryKey: [ROOT_KEY, "user-lookup"],
    queryFn: async () =>
      unwrap(await accessClient().GET("/users", { params: { query: { limit: LOOKUP_LIMIT } } })).items,
  });

export const useRoles = (): UseQueryResult<Schemas["Role"][], ApiError> =>
  useQuery<Schemas["Role"][], ApiError>({
    queryKey: [ROOT_KEY, "roles"],
    queryFn: async () => unwrap(await accessClient().GET("/roles")).items,
  });

export const usePermissionCatalog = (): UseQueryResult<Schemas["PermissionEntry"][], ApiError> =>
  useQuery<Schemas["PermissionEntry"][], ApiError>({
    queryKey: [ROOT_KEY, "permissions"],
    queryFn: async () => unwrap(await accessClient().GET("/permissions")).items,
    staleTime: 5 * 60_000,
  });

export const useUserOverrides = (userId: string): UseQueryResult<Schemas["UserOverrides"], ApiError> =>
  useQuery<Schemas["UserOverrides"], ApiError>({
    queryKey: [ROOT_KEY, "overrides", userId],
    queryFn: async () =>
      unwrap(await accessClient().GET("/users/{id}/overrides", { params: { path: { id: userId } } })),
  });

export const useSecuritySettings = (): UseQueryResult<Schemas["SecuritySettings"], ApiError> =>
  useQuery<Schemas["SecuritySettings"], ApiError>({
    queryKey: [ROOT_KEY, "security"],
    queryFn: async () => unwrap(await accessClient().GET("/settings/security")),
  });

export interface AuditFilters {
  feature: string;
  actorId: string;
  from: string;
  to: string;
}

export const EMPTY_AUDIT_FILTERS: AuditFilters = { feature: "", actorId: "", from: "", to: "" };

export const useAuditLog = (
  filters: AuditFilters,
  range: { from: string | undefined; to: string | undefined },
  cursor: string | undefined,
): UseQueryResult<Schemas["AuditLogPage"], ApiError> =>
  useQuery<Schemas["AuditLogPage"], ApiError>({
    queryKey: [ROOT_KEY, "audit", filters, cursor ?? null],
    queryFn: async () =>
      unwrap(
        await accessClient().GET("/audit", {
          params: {
            query: {
              limit: PAGE_SIZE,
              ...(filters.feature === "" ? {} : { feature: filters.feature }),
              ...(filters.actorId === "" ? {} : { actor_id: filters.actorId }),
              ...(range.from === undefined ? {} : { from: range.from }),
              ...(range.to === undefined ? {} : { to: range.to }),
              ...(cursor === undefined ? {} : { cursor }),
            },
          },
        }),
      ),
    placeholderData: keepPreviousData,
  });

export const useApiKeys = (): UseQueryResult<Schemas["ApiKey"][], ApiError> =>
  useQuery<Schemas["ApiKey"][], ApiError>({
    queryKey: [ROOT_KEY, "api-keys"],
    queryFn: async () => unwrap(await accessClient().GET("/api-keys")).items,
  });

export interface AccessActions {
  createUser: (body: Schemas["UserCreate"]) => Promise<Schemas["User"]>;
  updateUser: (id: string, body: Schemas["UserUpdate"]) => Promise<Schemas["User"]>;
  updateOverrides: (id: string, body: Schemas["PermissionOverrides"]) => Promise<Schemas["UserOverrides"]>;
  updateAppScope: (id: string, body: Schemas["AppScope"]) => Promise<Schemas["UserAppScope"]>;
  createRole: (body: Schemas["RoleInput"]) => Promise<Schemas["Role"]>;
  updateRole: (id: string, body: Schemas["RoleInput"]) => Promise<Schemas["Role"]>;
  updateSecurity: (body: Schemas["SecuritySettings"]) => Promise<Schemas["SecuritySettings"]>;
  createApiKey: (body: Schemas["ApiKeyCreate"]) => Promise<Schemas["ApiKeyCreated"]>;
  revokeApiKey: (id: string) => Promise<void>;
  submitStepUp: (body: Schemas["StepUpRequest"]) => Promise<Schemas["StepUpGrant"]>;
}

export const useAccessActions = (): AccessActions => {
  const queryClient = useQueryClient();
  const refresh = (...parts: string[]): Promise<void> =>
    queryClient.invalidateQueries({ queryKey: [ROOT_KEY, ...parts] });
  const settled = async <T>(value: T, ...parts: string[]): Promise<T> => {
    await refresh(...parts);
    return value;
  };
  const client = accessClient();
  return {
    createUser: async (body) => settled(unwrap(await client.POST("/users", { body })), "users"),
    updateUser: async (id, body) =>
      settled(unwrap(await client.PATCH("/users/{id}", { params: { path: { id } }, body })), "users"),
    updateOverrides: async (id, body) =>
      settled(unwrap(await client.PUT("/users/{id}/overrides", { params: { path: { id } }, body })), "overrides"),
    updateAppScope: async (id, body) =>
      settled(unwrap(await client.PUT("/users/{id}/app-scope", { params: { path: { id } }, body })), "users"),
    createRole: async (body) => settled(unwrap(await client.POST("/roles", { body })), "roles"),
    updateRole: async (id, body) =>
      settled(unwrap(await client.PUT("/roles/{id}", { params: { path: { id } }, body })), "roles"),
    updateSecurity: async (body) => settled(unwrap(await client.PUT("/settings/security", { body })), "security"),
    createApiKey: async (body) => settled(unwrap(await client.POST("/api-keys", { body })), "api-keys"),
    revokeApiKey: async (id) => {
      ensureOk(await client.DELETE("/api-keys/{id}", { params: { path: { id } } }));
      await refresh("api-keys");
    },
    submitStepUp: async (body) => {
      const grant = unwrap(await client.POST("/auth/step-up", { body }));
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      return grant;
    },
  };
};

export const useRefreshAccess = (): (() => Promise<void>) => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [ROOT_KEY] });
};
