import type { INestApplication } from "@nestjs/common";

export const API_PREFIX = "/api/v1";

export function configureApiPrefix(app: INestApplication): void {
  app.setGlobalPrefix(API_PREFIX, { exclude: ["healthz", "metrics"] });
}
