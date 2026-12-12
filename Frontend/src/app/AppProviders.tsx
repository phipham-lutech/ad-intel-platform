import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";

import { ToastProvider } from "../components/Toast";
import { ME_KEY } from "../features/auth/api";
import { isSessionExpired } from "../features/auth/errors";
import { StepUpProvider } from "../features/auth/StepUpProvider";
import { i18n } from "../i18n";

import type { ReactNode } from "react";

const retryQuery = (failureCount: number, error: unknown): boolean => !isSessionExpired(error) && failureCount < 1;

const createQueryClient = (): QueryClient => {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (isSessionExpired(error) && query.queryKey[0] !== ME_KEY[0]) {
          void client.invalidateQueries({ queryKey: ME_KEY });
        }
      },
    }),
    defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: retryQuery } },
  });
  return client;
};

export function AppProviders({ children }: { children: ReactNode }) {
  const [client] = useState(createQueryClient);
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <ToastProvider>
          <StepUpProvider>{children}</StepUpProvider>
        </ToastProvider>
      </QueryClientProvider>
    </I18nextProvider>
  );
}
