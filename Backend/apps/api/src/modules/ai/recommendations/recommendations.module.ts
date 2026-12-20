import { SqlLlmKeyStore, SqlLlmSettingsSource, SqlLlmStore } from "@adintel/llm-gateway";
import { Module } from "@nestjs/common";

import { EVIDENCE_PACK_SOURCE, UnavailableEvidencePackSource } from "./evidence-pack.source";
import { PgRecommendationRepository } from "./pg-recommendation-repository";
import { createRecommendationLlm, RECOMMENDATION_LLM } from "./recommendation-llm";
import { RecommendationsController } from "./recommendations.controller";
import { RECOMMENDATION_REPOSITORY } from "./recommendations.repository";
import { RecommendationsService } from "./recommendations.service";
import { loadApiEnv } from "../../../env";
import { createCipher } from "../../connections/connections.tokens";
import { AuthModule, PG_POOL } from "../../iam/auth/auth.module";

import type { Pool } from "pg";

@Module({
  imports: [AuthModule],
  controllers: [RecommendationsController],
  providers: [
    RecommendationsService,
    {
      provide: RECOMMENDATION_REPOSITORY,
      useFactory: (pool: Pool) => new PgRecommendationRepository(pool),
      inject: [PG_POOL],
    },
    {
      provide: RECOMMENDATION_LLM,
      useFactory: (pool: Pool) => {
        const env = loadApiEnv();
        const cipher = createCipher(env.CREDENTIAL_ENCRYPTION_KEY);
        const decrypt = cipher === null ? null : (stored: string): string => cipher.decrypt(stored);
        return createRecommendationLlm(
          new SqlLlmStore(pool),
          env,
          new SqlLlmSettingsSource(pool, decrypt),
          decrypt === null ? undefined : new SqlLlmKeyStore(pool, decrypt),
        );
      },
      inject: [PG_POOL],
    },
    { provide: EVIDENCE_PACK_SOURCE, useClass: UnavailableEvidencePackSource },
  ],
})
export class RecommendationsModule {}
