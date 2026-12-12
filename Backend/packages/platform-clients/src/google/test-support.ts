import { generateKeyPairSync } from "node:crypto";

import type { ServiceAccountKey } from "./errors";

const KEY_PAIR = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

export const TEST_PUBLIC_KEY = KEY_PAIR.publicKey;
export const TEST_PRIVATE_KEY = KEY_PAIR.privateKey;
export const TEST_TOKEN_URI = "https://oauth2.googleapis.com/token";
export const TEST_CLIENT_EMAIL = "reader@example-project.iam.gserviceaccount.com";

export function serviceAccountKey(overrides: Partial<ServiceAccountKey> = {}): ServiceAccountKey {
  return { clientEmail: TEST_CLIENT_EMAIL, privateKey: TEST_PRIVATE_KEY, tokenUri: TEST_TOKEN_URI, ...overrides };
}

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export interface TestLogger {
  readonly info: jest.Mock<undefined, [string]>;
  readonly warn: jest.Mock<undefined, [string]>;
  lines(): string;
}

export function testLogger(): TestLogger {
  const info = jest.fn<undefined, [string]>();
  const warn = jest.fn<undefined, [string]>();
  const lines = (): string => [...info.mock.calls, ...warn.mock.calls].map((call) => call[0]).join("\n");
  return { info, warn, lines };
}
