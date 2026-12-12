import { RouterProvider } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";

import { AppProviders } from "../../app/AppProviders";
import { handlers } from "../../app/mocks/handlers";
import { createAppRouter } from "../../app/router";

import { authHandlers, resetAuthMock } from "./mocks/handlers";

export const startAuthServer = () => {
  const server = setupServer(...authHandlers, ...handlers);
  beforeAll(() => {
    server.listen({ onUnhandledFrame: "error" });
  });
  afterEach(() => {
    server.resetHandlers();
    resetAuthMock();
  });
  afterAll(() => {
    server.close();
  });
  return server;
};

export const mountApp = (url: string) => {
  const router = createAppRouter({ initialEntries: [url] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
};
