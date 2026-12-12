import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";

import { createTestBackend } from "./test-utils";

import type { AccessStore } from "./mocks/handlers";
import type { SetupServer } from "msw/node";

export const installAccessServer = (): { store: () => AccessStore; server: SetupServer } => {
  const server = setupServer();
  let current = createTestBackend();
  beforeAll(() => {
    server.listen({ onUnhandledFrame: "error" });
  });
  beforeEach(() => {
    current = createTestBackend();
    server.use(...current.handlers);
  });
  afterEach(() => {
    server.resetHandlers();
  });
  afterAll(() => {
    server.close();
  });
  return { store: () => current.store, server };
};
