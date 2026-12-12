import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";

import { API_BASE_PATH } from "../../../api/client";
import { handlers as appHandlers } from "../../../app/mocks/handlers";
import { ToastProvider } from "../../../components/Toast";
import { i18n } from "../../../i18n";

import { createAccessMockHandlers, createAccessStore } from "./mocks/handlers";
import { StepUpProvider } from "./StepUp";

import type { AccessStore } from "./mocks/handlers";
import type { RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";

export const createTestBackend = (): { store: AccessStore; handlers: ReturnType<typeof createAccessMockHandlers> } => {
  const store = createAccessStore();
  return { store, handlers: [...createAccessMockHandlers(`*${API_BASE_PATH}`, store), ...appHandlers] };
};

export const renderAccess = (ui: ReactElement): RenderResult => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <ToastProvider>
          <StepUpProvider>{ui}</StepUpProvider>
        </ToastProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
};
