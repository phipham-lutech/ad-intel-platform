import { setupWorker } from "msw/browser";

import { handlers } from "./handlers";

export const startMockWorker = async (): Promise<void> => {
  await setupWorker(...handlers).start({ onUnhandledFrame: "bypass", quiet: true });
};
