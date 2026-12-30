import { Module } from "@nestjs/common";

import { AttributesService } from "./attributes.service";
import {
  ATTRIBUTE_REPOSITORY,
  CATALOG_REPOSITORY,
  CREATIVE_DETAIL_READER,
  NAMING_REPOSITORY,
} from "./attributes.types";
import { AttributeCatalogService } from "./catalog.service";
import { CreativeAttributesController } from "./creative-attributes.controller";
import { NamingConventionsController } from "./naming-conventions.controller";
import { NamingService } from "./naming.service";
import { PgAttributeRepository } from "./pg-attribute-repository";
import { PgCreativeDetailReader } from "./pg-creative-detail-reader";
import { PgCatalogRepository, PgNamingRepository } from "./pg-naming-repository";
import { AnalyticsReadModule } from "../../analytics/analytics-read.module";
import { AnalyticsModule } from "../../analytics/analytics.module";
import { AnalyticsService } from "../../analytics/analytics.service";
import { AuthModule, PG_POOL } from "../../iam/auth/auth.module";

import type { Pool } from "pg";

@Module({
  imports: [AuthModule, AnalyticsModule, AnalyticsReadModule],
  controllers: [CreativeAttributesController, NamingConventionsController],
  providers: [
    AttributesService,
    NamingService,
    AttributeCatalogService,
    { provide: ATTRIBUTE_REPOSITORY, useFactory: (pool: Pool) => new PgAttributeRepository(pool), inject: [PG_POOL] },
    { provide: NAMING_REPOSITORY, useFactory: (pool: Pool) => new PgNamingRepository(pool), inject: [PG_POOL] },
    { provide: CATALOG_REPOSITORY, useFactory: (pool: Pool) => new PgCatalogRepository(pool), inject: [PG_POOL] },
    {
      provide: CREATIVE_DETAIL_READER,
      useFactory: (pool: Pool, analytics: AnalyticsService) => new PgCreativeDetailReader(pool, analytics),
      inject: [PG_POOL, AnalyticsService],
    },
  ],
  exports: [AttributesService, NamingService, AttributeCatalogService],
})
export class AttributesModule {}
