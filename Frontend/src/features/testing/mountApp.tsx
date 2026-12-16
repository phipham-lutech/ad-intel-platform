import { RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";

import { AppProviders } from "../../app/AppProviders";
import { handlers } from "../../app/mocks/handlers";
import { createAppRouter } from "../../app/router";

import type { HttpHandler } from "msw";

export const setupMockServer = () => {
  const server = setupServer(...handlers);
  beforeAll(() => {
    server.listen({ onUnhandledFrame: "error" });
  });
  afterEach(() => {
    server.resetHandlers();
  });
  afterAll(() => {
    server.close();
  });
  return {
    use: (...extra: HttpHandler[]) => {
      server.use(...extra);
    },
  };
};

export const mountApp = async (url: string) => {
  const router = createAppRouter({ initialEntries: [url] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await screen.findByRole("main", { hidden: true });
  return router;
};
