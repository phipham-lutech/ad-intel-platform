import { Logger, Module } from "@nestjs/common";

import { AD_ACCOUNT_REPOSITORY } from "./ad-accounts/ad-account.repository";
import { AdAccountService } from "./ad-accounts/ad-account.service";
import { AdAccountsController } from "./ad-accounts/ad-accounts.controller";
import { PgAdAccountRepository } from "./ad-accounts/pg-ad-account-repository";
import { CONNECTIONS_CLOCK, SECRET_CIPHER, createCipher } from "./connections.tokens";
import { createPlatformConnectors } from "./credentials/connectors/connectors.factory";
import { CREDENTIAL_REPOSITORY } from "./credentials/credential.repository";
import { CredentialService } from "./credentials/credential.service";
import { CredentialsController } from "./credentials/credentials.controller";
import { PgCredentialRepository } from "./credentials/pg-credential-repository";
import { PLATFORM_CONNECTORS } from "./credentials/platform-connector";
import { AdjustMappingService } from "./mappings/adjust-mapping.service";
import { CampaignMappingService } from "./mappings/campaign-mapping.service";
import { MAPPING_EVENT_PUBLISHER, RedisMappingEventPublisher } from "./mappings/mapping-event.publisher";
import { MAPPING_REPOSITORY } from "./mappings/mapping.repository";
import { MappingsController } from "./mappings/mappings.controller";
import { PgMappingRepository } from "./mappings/pg-mapping-repository";
import { loadApiEnv } from "../../env";
import { AuthModule, PG_POOL, REDIS_CLIENT } from "../iam/auth/auth.module";

import type { Clock } from "./connections.tokens";
import type { MappingRepository } from "./mappings/mapping.repository";
import type { Redis } from "ioredis";
import type { Pool } from "pg";

function createLogger(): { info(message: string): void; warn(message: string): void } {
  const logger = new Logger("Connections");
  return {
    info: (message) => {
      logger.log(message);
    },
    warn: (message) => {
      logger.warn(message);
    },
  };
}

@Module({
  imports: [AuthModule],
  controllers: [CredentialsController, AdAccountsController, MappingsController],
  providers: [
    CredentialService,
    AdAccountService,
    AdjustMappingService,
    CampaignMappingService,
    { provide: CONNECTIONS_CLOCK, useFactory: (): Clock => () => new Date() },
    { provide: SECRET_CIPHER, useFactory: () => createCipher(loadApiEnv().CREDENTIAL_ENCRYPTION_KEY) },
    { provide: CREDENTIAL_REPOSITORY, useFactory: (pool: Pool) => new PgCredentialRepository(pool), inject: [PG_POOL] },
    { provide: AD_ACCOUNT_REPOSITORY, useFactory: (pool: Pool) => new PgAdAccountRepository(pool), inject: [PG_POOL] },
    { provide: MAPPING_REPOSITORY, useFactory: (pool: Pool) => new PgMappingRepository(pool), inject: [PG_POOL] },
    {
      provide: MAPPING_EVENT_PUBLISHER,
      useFactory: (redis: Redis) => new RedisMappingEventPublisher(redis),
      inject: [REDIS_CLIENT],
    },
    {
      provide: PLATFORM_CONNECTORS,
      useFactory: (mappings: MappingRepository) =>
        createPlatformConnectors({
          fetch: (url, init) => fetch(url, init),
          logger: createLogger(),
          knownAdjustAppTokens: () => mappings.adjustAppTokens(),
          now: () => new Date(),
        }),
      inject: [MAPPING_REPOSITORY],
    },
  ],
  exports: [CampaignMappingService],
})
export class ConnectionsModule {}
