export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ClientLogger {
  info(message: string): void;
  warn(message: string): void;
}

export const silentLogger: ClientLogger = {
  info: () => undefined,
  warn: () => undefined,
};
