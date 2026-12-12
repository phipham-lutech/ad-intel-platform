import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getApi, unwrap } from "../connections/form-kit";

import type { Schemas } from "../../../api/client";
import type { ApiError } from "../../../app/api";
import type { StepUpApi } from "../connections/form-kit";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

export const FX_KEY = ["settings", "fx-rates"] as const;

export interface FxQuery {
  from: string;
  to: string;
  sourceCurrency: string;
}

export const useFxRates = (query: FxQuery): UseQueryResult<Schemas["FxRate"][], ApiError> =>
  useQuery<Schemas["FxRate"][], ApiError>({
    queryKey: [...FX_KEY, query],
    queryFn: async () =>
      unwrap(
        await getApi().GET("/fx-rates", {
          params: {
            query: {
              from: query.from,
              to: query.to,
              ...(query.sourceCurrency === "all" ? {} : { source_currency: query.sourceCurrency }),
            },
          },
        }),
      ).items,
  });

export interface FxOverrideInput {
  date: string;
  body: Schemas["FxRateOverride"];
}

export const useOverrideFx = (stepUp: StepUpApi): UseMutationResult<Schemas["FxRate"], ApiError, FxOverrideInput> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["FxRate"], ApiError, FxOverrideInput>({
    mutationFn: ({ date, body }) =>
      stepUp.run(async () => unwrap(await getApi().PUT("/fx-rates/{date}", { params: { path: { date } }, body }))),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: FX_KEY });
    },
  });
};
