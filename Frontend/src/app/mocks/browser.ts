import { setupWorker } from "msw/browser";

import { authHandlers } from "../../features/auth/mocks/handlers";

import { handlers, stepUpBridge } from "./handlers";

export const startMockWorker = async (): Promise<void> => {
  await setupWorker(stepUpBridge, ...authHandlers, ...handlers).start({ onUnhandledFrame: "bypass", quiet: true });
};
