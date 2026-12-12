import { API_BASE_PATH, createApiClient, toApiError } from "../../../api/client";

import type { ApiClient } from "../../../api/client";

let shared: ApiClient | undefined;

export const accessClient = (): ApiClient => {
  shared ??= createApiClient({ baseUrl: `${globalThis.location.origin}${API_BASE_PATH}` });
  return shared;
};

interface Outcome<T> {
  data?: T | undefined;
  error?: unknown;
  response: Response;
}

export const unwrap = <T>(result: Outcome<T>): T => {
  if (result.data === undefined) throw toApiError(result.error, result.response.status);
  return result.data;
};

export const ensureOk = (result: { error?: unknown; response: Response }): void => {
  if (!result.response.ok) throw toApiError(result.error, result.response.status);
};
