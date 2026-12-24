#!/usr/bin/env node
// Creates a Cost Consumer in the local database so the Postman collection can call the Cost Export routes.
// Prints the api key and signing secret once; only their hash and sealed form are stored.
// EXPORT_SECRET_KEY is added to .env when it is missing, and data-core must be restarted to pick it up.
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const backend = join(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = join(backend, ".env");
const env = Object.fromEntries(
  readFileSync(envPath, "utf8")
    .split("\n")
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);

const databaseUrl = env.DATABASE_URL;
if (!databaseUrl || !/@(127\.0\.0\.1|localhost)[:/]/.test(databaseUrl)) {
  throw new Error("DATABASE_URL must point at a local database; this script is for development only.");
}

let secretKey = env.EXPORT_SECRET_KEY;
if (!secretKey) {
  secretKey = randomBytes(32).toString("base64");
  appendFileSync(envPath, `\nEXPORT_SECRET_KEY=${secretKey}\n`);
  console.log("EXPORT_SECRET_KEY was missing: added to .env. Restart data-core so it mounts the export route.");
}

const NAME = process.argv[2] ?? "local-postman";
const apiKey = `ck_${randomBytes(16).toString("hex")}`;
const signingSecret = randomBytes(24).toString("hex");

// base64(nonce || AES-256-GCM ciphertext || tag), the layout data-core opens.
const nonce = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", Buffer.from(secretKey, "base64"), nonce);
const sealed = Buffer.concat([nonce, cipher.update(signingSecret, "utf8"), cipher.final(), cipher.getAuthTag()]);

const { Client } = createRequire(join(backend, "apps/workers/package.json"))("pg");
const client = new Client({ connectionString: databaseUrl });
await client.connect();
try {
  const exists = await client.query("SELECT 1 FROM cost_consumers WHERE name = $1", [NAME]);
  if (exists.rowCount) throw new Error(`a Cost Consumer named ${NAME} already exists; pass another name`);
  const stores = (
    await client.query("SELECT DISTINCT store_id FROM apps WHERE store_id IS NOT NULL ORDER BY 1")
  ).rows.map((row) => row.store_id);
  await client.query(
    `INSERT INTO cost_consumers (name, key_prefix, key_hash, signing_secret_ciphertext, ip_allowlist, store_ids)
     VALUES ($1, $2, $3, $4, ARRAY['127.0.0.1/32']::cidr[], $5)`,
    [NAME, apiKey.slice(0, 9), createHash("sha256").update(apiKey).digest("hex"), sealed.toString("base64"), stores],
  );
  console.log(`Cost Consumer ${NAME} created for ${stores.length} stores, allowed from 127.0.0.1.`);
  console.log(`api_key=${apiKey}\nsigning_secret=${signingSecret}`);
} finally {
  await client.end();
}
