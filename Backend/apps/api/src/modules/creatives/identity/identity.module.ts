import { Module } from "@nestjs/common";

import { CreativeIdentityController } from "./identity.controller";
import { CreativeIdentityService } from "./identity.service";
import { CREATIVE_IDENTITY_REPOSITORY } from "./identity.types";
import { PgCreativeIdentityRepository } from "./pg-identity-repository";
import { CreativeReadModule } from "../../analytics/creative-read.module";
import { AuthModule, PG_POOL } from "../../iam/auth/auth.module";

import type { Pool } from "pg";

@Module({
  imports: [AuthModule, CreativeReadModule],
  controllers: [CreativeIdentityController],
  providers: [
    CreativeIdentityService,
    {
      provide: CREATIVE_IDENTITY_REPOSITORY,
      useFactory: (pool: Pool) => new PgCreativeIdentityRepository(pool),
      inject: [PG_POOL],
    },
  ],
})
export class CreativeIdentityModule {}
