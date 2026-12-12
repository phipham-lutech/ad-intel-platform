import { RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";

import { AppProviders } from "../../app/AppProviders";
import { handlers } from "../../app/mocks/handlers";
import { createAppRouter } from "../../app/router";

import { resetCreativeStore } from "./mocks/handlers";

export const server = setupServer(...handlers);

export const setupMockServer = (): void => {
  beforeAll(() => {
    server.listen({ onUnhandledFrame: "error" });
  });
  afterEach(() => {
    server.resetHandlers();
    resetCreativeStore();
  });
  afterAll(() => {
    server.close();
  });
};

export const mount = async (url: string) => {
  const router = createAppRouter({ initialEntries: [url] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await screen.findByRole("main");
  return router;
};
