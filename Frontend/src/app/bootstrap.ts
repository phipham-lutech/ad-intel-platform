export const shouldUseMocks = (env: ImportMetaEnv): boolean => env.DEV && env.VITE_USE_MOCKS !== "false";

export const enableMocksIfNeeded = async (env: ImportMetaEnv = import.meta.env): Promise<void> => {
  if (!shouldUseMocks(env)) return;
  const { startMockWorker } = await import("./mocks/browser");
  await startMockWorker();
};
