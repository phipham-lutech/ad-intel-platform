import { setupWorker } from "msw/browser";

import { authHandlers } from "../../features/auth/mocks/handlers";

import { handlers } from "./handlers";

export const startMockWorker = async (): Promise<void> => {
  await setupWorker(...authHandlers, ...handlers).start({ onUnhandledFrame: "bypass", quiet: true });
};
