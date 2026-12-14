import { Module } from "@nestjs/common";

import { ADMIN_REPOSITORY } from "./admin.types";
import { PgAdminRepository } from "./pg-admin-repository";
import { RolesController } from "./roles.controller";
import { RolesService } from "./roles.service";
import { SecuritySettingsController } from "./security-settings.controller";
import { SecuritySettingsService } from "./security-settings.service";
import { UsersController } from "./users.controller";
import { UsersService } from "./users.service";
import { AuthModule, PG_POOL } from "../auth/auth.module";
import { RbacModule } from "../rbac/rbac.module";

import type { Pool } from "pg";

@Module({
  imports: [AuthModule, RbacModule],
  controllers: [UsersController, RolesController, SecuritySettingsController],
  providers: [
    UsersService,
    RolesService,
    SecuritySettingsService,
    { provide: ADMIN_REPOSITORY, useFactory: (pool: Pool) => new PgAdminRepository(pool), inject: [PG_POOL] },
  ],
})
export class AdminModule {}
