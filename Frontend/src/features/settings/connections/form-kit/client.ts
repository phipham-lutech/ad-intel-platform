import { API_BASE_PATH, createApiClient } from "../../../../api/client";

import type { ApiClient } from "../../../../api/client";

let shared: ApiClient | undefined;

export const getApi = (): ApiClient => {
  shared ??= createApiClient({ baseUrl: `${globalThis.location.origin}${API_BASE_PATH}` });
  return shared;
};
