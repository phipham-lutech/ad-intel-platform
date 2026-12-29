import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { I18nextProvider } from "react-i18next";

import { API_BASE_PATH } from "../../../api/client";
import { handlers as appHandlers } from "../../../app/mocks/handlers";
import { ToastProvider } from "../../../components/Toast";
import { i18n } from "../../../i18n";

import { createAccessMockHandlers, createAccessStore } from "./mocks/handlers";
import { ME_USER_ID } from "./mocks/seed";
import { StepUpProvider } from "./StepUp";

import type { Schemas } from "../../../api/client";
import type { AccessStore } from "./mocks/handlers";
import type { RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";

export const createTestBackend = (): { store: AccessStore; handlers: ReturnType<typeof createAccessMockHandlers> } => {
  const store = createAccessStore();
  return { store, handlers: [...createAccessMockHandlers(`*${API_BASE_PATH}`, store), ...appHandlers] };
};

export const signedInAs = (user: Partial<Schemas["CurrentUser"]>) =>
  http.get(`*${API_BASE_PATH}/auth/me`, () =>
    HttpResponse.json({
      csrf_token: "t",
      user: {
        id: ME_USER_ID,
        email: "linh.nguyen@lutech.vn",
        display_name: "Linh Nguyen",
        roles: ["Branch Admin"],
        permissions: [],
        role_level: "branch",
        app_scope: { all: true, app_ids: [] },
        step_up_expires_at: null,
        two_factor_enabled: false,
        two_factor_required: false,
        ...user,
      },
    }),
  );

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
