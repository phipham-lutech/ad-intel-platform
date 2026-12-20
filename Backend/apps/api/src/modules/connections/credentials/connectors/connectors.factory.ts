import {
  AdjustClient,
  GoogleAdsClient,
  GoogleTokenProvider,
  GraphApiClient,
  TiktokClient,
} from "@adintel/platform-clients";

import { AdjustConnector } from "./adjust.connector";
import { AdsManagementConnector } from "./ads-management.connector";
import { GoogleConnector } from "./google.connector";
import { AnthropicConnector, ApiKeyLlmConnector } from "./llm.connector";
import { MetaConnector } from "./meta.connector";
import { TiktokConnector } from "./tiktok.connector";

import type { PlatformConnectors } from "../platform-connector";
import type { ClientLogger, FetchLike } from "@adintel/platform-clients";

export interface ConnectorDeps {
  readonly fetch: FetchLike;
  readonly logger: ClientLogger;
}

export function createPlatformConnectors(deps: ConnectorDeps): PlatformConnectors {
  const googleTokens = new GoogleTokenProvider(deps.fetch, deps.logger);
  return {
    meta: new MetaConnector(new GraphApiClient({ fetch: deps.fetch, logger: deps.logger })),
    google: new GoogleConnector(
      (developerToken) =>
        new GoogleAdsClient({
          tokens: googleTokens,
          fetch: deps.fetch,
          logger: deps.logger,
          ...(developerToken === undefined ? {} : { developerToken }),
        }),
    ),
    tiktok: new TiktokConnector(new TiktokClient({ fetch: deps.fetch })),
    adjust: new AdjustConnector(new AdjustClient({ fetch: deps.fetch })),
    ads_management: new AdsManagementConnector(deps.fetch),
    anthropic: new AnthropicConnector(deps.fetch),
    gemini: new ApiKeyLlmConnector("gemini", deps.fetch),
    gemini_gateway: new ApiKeyLlmConnector("gemini_gateway", deps.fetch),
    openai: new ApiKeyLlmConnector("openai", deps.fetch),
  };
}
