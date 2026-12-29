import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { toApiError } from "../../api/client";
import { getClient } from "../../app/api";
import { useToast } from "../../components/Toast";

import { isTwoFactorEnrolmentRequired, translateError } from "./errors";

import type { Schemas, ApiError } from "../../api/client";
import type { UseMutationResult } from "@tanstack/react-query";

export const ME_KEY = ["me"] as const;

const AUTH_FLOW = { authFlow: true } as const;

type CurrentUser = Schemas["CurrentUser"];

const ensureOk = (result: { error?: unknown; response: Response }): void => {
  if (result.error !== undefined || !result.response.ok) throw toApiError(result.error, result.response.status);
};

const unwrap = <T>(result: { data?: T | undefined; error?: unknown; response: Response }): T => {
  ensureOk(result);
  if (result.data === undefined) throw toApiError(undefined, result.response.status);
  return result.data;
};

export interface LoginInput {
  email: string;
  password: string;
  totpCode?: string | undefined;
  recoveryCode?: string | undefined;
}

export const toLoginBody = (input: LoginInput): Schemas["LoginRequest"] => ({
  email: input.email,
  password: input.password,
  ...(input.totpCode === undefined ? {} : { totp_code: input.totpCode }),
  ...(input.recoveryCode === undefined ? {} : { recovery_code: input.recoveryCode }),
});

export interface StepUpInput {
  password?: string | undefined;
  totpCode?: string | undefined;
}

export const toStepUpBody = (input: StepUpInput): Schemas["StepUpRequest"] => ({
  ...(input.password === undefined ? {} : { password: input.password }),
  ...(input.totpCode === undefined ? {} : { totp_code: input.totpCode }),
});

export const useLogin = (): UseMutationResult<Schemas["Session"], ApiError, LoginInput> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["Session"], ApiError, LoginInput>({
    meta: AUTH_FLOW,
    mutationFn: async (input) => unwrap(await getClient().POST("/auth/login", { body: toLoginBody(input) })),
    onSuccess: (session) => {
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== ME_KEY[0] });
      queryClient.setQueryData<CurrentUser>(ME_KEY, session.user);
    },
    onError: (error) => {
      if (isTwoFactorEnrolmentRequired(error)) queryClient.removeQueries();
    },
  });
};

export const useLogout = (): UseMutationResult<undefined, ApiError, undefined> =>
  useMutation<undefined, ApiError, undefined>({
    meta: AUTH_FLOW,
    mutationFn: async () => {
      ensureOk(await getClient().POST("/auth/logout"));
      return undefined;
    },
  });

export const useSignOut = (): { signOut: () => void; pending: boolean } => {
  const logout = useLogout();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { t } = useTranslation("auth");
  const { toast } = useToast();
  const signOut = (): void => {
    logout.mutate(undefined, {
      onSuccess: () => {
        router.history.replace("/login");
        queryClient.clear();
      },
      onError: (error) => {
        toast({ kind: "error", message: translateError(t, error) });
      },
    });
  };
  return { signOut, pending: logout.isPending };
};

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

export const useChangePassword = (): UseMutationResult<undefined, ApiError, ChangePasswordInput> =>
  useMutation<undefined, ApiError, ChangePasswordInput>({
    mutationFn: async (input) => {
      ensureOk(
        await getClient().POST("/auth/password", {
          body: { current_password: input.currentPassword, new_password: input.newPassword },
        }),
      );
      return undefined;
    },
  });

export const useSetAvatar = (): UseMutationResult<undefined, ApiError, string | null> => {
  const queryClient = useQueryClient();
  return useMutation<undefined, ApiError, string | null>({
    mutationFn: async (avatar) => {
      ensureOk(await getClient().PUT("/auth/avatar", { body: { avatar } }));
      return undefined;
    },
    onSuccess: (_, avatar) => {
      queryClient.setQueryData<CurrentUser>(ME_KEY, (current) =>
        current === undefined ? current : { ...current, avatar },
      );
    },
  });
};

export const useSetupTwoFactor = (): UseMutationResult<Schemas["TwoFactorSetup"], ApiError, undefined> =>
  useMutation<Schemas["TwoFactorSetup"], ApiError, undefined>({
    meta: AUTH_FLOW,
    mutationFn: async () => unwrap(await getClient().POST("/auth/2fa/setup")),
  });

export const useVerifyTwoFactor = (): UseMutationResult<Schemas["RecoveryCodes"], ApiError, string> =>
  useMutation<Schemas["RecoveryCodes"], ApiError, string>({
    meta: AUTH_FLOW,
    mutationFn: async (code) => unwrap(await getClient().POST("/auth/2fa/verify", { body: { code } })),
  });

export const useDisableTwoFactor = (): UseMutationResult<undefined, ApiError, string> => {
  const queryClient = useQueryClient();
  return useMutation<undefined, ApiError, string>({
    meta: AUTH_FLOW,
    mutationFn: async (code) => {
      ensureOk(await getClient().POST("/auth/2fa/disable", { body: { code } }));
      return undefined;
    },
    onSuccess: () => {
      queryClient.setQueryData<CurrentUser>(ME_KEY, (current) =>
        current === undefined ? current : { ...current, two_factor_enabled: false },
      );
    },
  });
};

export const useStepUp = (): UseMutationResult<Schemas["StepUpGrant"], ApiError, StepUpInput> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["StepUpGrant"], ApiError, StepUpInput>({
    meta: AUTH_FLOW,
    mutationFn: async (input) => unwrap(await getClient().POST("/auth/step-up", { body: toStepUpBody(input) })),
    onSuccess: (grant) => {
      queryClient.setQueryData<CurrentUser>(ME_KEY, (current) =>
        current === undefined ? current : { ...current, step_up_expires_at: grant.expires_at },
      );
    },
  });
};
