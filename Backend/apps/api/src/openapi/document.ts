import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

import { API_PREFIX } from "./api-prefix";
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from "./contract/endpoint";
import { normalizeDocument } from "./normalize";

import type { OpenApiDocument } from "./normalize";
import type { INestApplication } from "@nestjs/common";

export type { OpenApiDocument } from "./normalize";

export function buildOpenApiDocument(app: INestApplication): OpenApiDocument {
  const config = new DocumentBuilder()
    .setOpenAPIVersion("3.1.0")
    .setTitle("Ads Analytics API")
    .setDescription("Dashboard API. Errors are { code, params }; lists use cursor pagination.")
    .setVersion("1.0.0")
    .addCookieAuth(SESSION_COOKIE, { type: "apiKey", in: "cookie", name: SESSION_COOKIE }, "session")
    .addApiKey(
      {
        type: "apiKey",
        in: "header",
        name: CSRF_HEADER,
        description: `Double-submit token: same value as the ${CSRF_COOKIE} cookie and Session.csrf_token`,
      },
      "csrf",
    )
    .build();
  const raw = SwaggerModule.createDocument(app, config, {
    ignoreGlobalPrefix: false,
    operationIdFactory: (_controllerKey: string, methodKey: string) => methodKey,
  });
  return normalizeDocument(raw, API_PREFIX);
}
