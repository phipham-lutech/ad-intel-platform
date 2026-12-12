const GRAPH_BASE = "https://graph.facebook.com";

export const DEFAULT_GRAPH_API_VERSION = "v26.0";

export interface MetaGraphConfig {
  readonly version: string;
  readonly baseUrl?: string;
}

export function graphUrl(config: MetaGraphConfig, path: string): string {
  return `${config.baseUrl ?? GRAPH_BASE}/${config.version}/${path.replace(/^\/+/, "")}`;
}
