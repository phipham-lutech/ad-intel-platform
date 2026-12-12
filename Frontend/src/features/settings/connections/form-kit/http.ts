import { toApiError } from "../../../../api/client";

interface FetchResult<T> {
  data?: T | undefined;
  error?: unknown;
  response: Response;
}

export const unwrap = <T>(result: FetchResult<T>): T => {
  if (result.data === undefined) throw toApiError(result.error, result.response.status);
  return result.data;
};
