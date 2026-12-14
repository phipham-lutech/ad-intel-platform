import { Module } from "@nestjs/common";

import { ApiKeysController } from "./api-keys.controller";
import { ApiKeysService } from "./api-keys.service";
import { API_KEY_REPOSITORY } from "./api-keys.types";
import { PgApiKeyRepository } from "./pg-api-key-repository";
import { AuthModule, PG_POOL } from "../auth/auth.module";

import type { Pool } from "pg";

@Module({
  imports: [AuthModule],
  controllers: [ApiKeysController],
  providers: [
    ApiKeysService,
    { provide: API_KEY_REPOSITORY, useFactory: (pool: Pool) => new PgApiKeyRepository(pool), inject: [PG_POOL] },
  ],
})
export class ApiKeysModule {}
