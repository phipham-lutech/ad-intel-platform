import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getApi, unwrap } from "../connections/form-kit";

import type { Schemas } from "../../../api/client";
import type { ApiError } from "../../../app/api";
import type { StepUpApi } from "../connections/form-kit";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

export const FORMULAS_KEY = ["settings", "formula-versions"] as const;

export const useFormulaVersions = (): UseQueryResult<Schemas["FormulaVersion"][], ApiError> =>
  useQuery<Schemas["FormulaVersion"][], ApiError>({
    queryKey: FORMULAS_KEY,
    queryFn: async () => unwrap(await getApi().GET("/formula-versions")).items,
  });

export const useCreateFormula = (
  stepUp: StepUpApi,
): UseMutationResult<Schemas["FormulaVersion"], ApiError, Schemas["FormulaVersionInput"]> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["FormulaVersion"], ApiError, Schemas["FormulaVersionInput"]>({
    mutationFn: (body) =>
      stepUp.run(async () => unwrap(await getApi().POST("/formula-versions", { body })), { eager: false }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: FORMULAS_KEY });
    },
  });
};

export const useActivateFormula = (
  stepUp: StepUpApi,
): UseMutationResult<Schemas["FormulaVersion"], ApiError, string> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["FormulaVersion"], ApiError, string>({
    mutationFn: (id) =>
      stepUp.run(async () =>
        unwrap(await getApi().POST("/formula-versions/{id}/activate", { params: { path: { id } } })),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: FORMULAS_KEY });
    },
  });
};
