export const shouldUseMocks = (env: ImportMetaEnv): boolean => env.DEV && env.VITE_USE_MOCKS !== "false";

export const enableMocksIfNeeded = async (): Promise<void> => {
  if (import.meta.env.DEV && shouldUseMocks(import.meta.env)) {
    const { startMockWorker } = await import("./mocks/browser");
    await startMockWorker();
  }
};
