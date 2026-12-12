import { Module } from "@nestjs/common";

import { loadWorkersEnv } from "./env";
import { HealthServer } from "./health.server";

@Module({
  providers: [{ provide: HealthServer, useFactory: () => new HealthServer(loadWorkersEnv().WORKERS_HEALTH_PORT) }],
})
export class WorkersModule {}
