import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

const deployDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(path, "utf8");
const local = parse(read(join(deployDir, "compose.local.yml")), { merge: true });
const dev = parse(read(join(deployDir, "compose.dev.yml")));
const hostEnv = Object.fromEntries(
  read(join(deployDir, "host-dev.env"))
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);

const localDefault = (value) => String(value).replace(/\$\{[A-Z0-9_]+:-([^}]*)\}/g, "$1");

function devScript(args) {
  return spawnSync("bash", [join(deployDir, "scripts/dev.sh"), ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, LOCAL_DRY_RUN: "1", ENV_FILE: "/nonexistent/.env.local" },
  });
}

describe("compose.dev.yml", () => {
  it("only publishes ports, on localhost, of services compose.local.yml defines", () => {
    for (const [name, service] of Object.entries(dev.services)) {
      assert.ok(local.services[name], name);
      assert.deepEqual(Object.keys(service), ["ports"], name);
      for (const port of service.ports) assert.match(port, /^127\.0\.0\.1:/, `${name} ${port}`);
    }
  });
});

describe("host-dev.env", () => {
  it("uses the same secrets and bucket as the api, workers and data-core containers", () => {
    const keys = {
      api: ["CREDENTIAL_ENCRYPTION_KEY", "TWO_FACTOR_ENCRYPTION_KEY", "DATA_CORE_INTERNAL_TOKEN"],
      workers: ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_RAW"],
    };
    for (const [service, names] of Object.entries(keys)) {
      for (const key of names) {
        assert.equal(hostEnv[key], localDefault(local.services[service].environment[key]), `${service} ${key}`);
      }
    }
  });

  it("reaches the database through the port compose.local.yml publishes", () => {
    const password = localDefault(local.services.postgres.environment.POSTGRES_PASSWORD);
    const port = localDefault(local.services.postgres.ports[0]).split(":")[1];
    assert.equal(hostEnv.DATABASE_URL, `postgres://adintel:${password}@127.0.0.1:${port}/adintel?sslmode=disable`);
    const redisPort = localDefault(local.services.redis.ports[0]).split(":")[1];
    assert.equal(hostEnv.REDIS_URL, `redis://127.0.0.1:${redisPort}`);
  });

  it("serves the api on the port the Vite proxy targets", () => {
    const vite = read(join(deployDir, "../../Frontend/vite.config.ts"));
    assert.match(vite, new RegExp(`"http://127\\.0\\.0\\.1:${hostEnv.API_PORT}"`));
  });
});

describe("dev.sh", () => {
  it("rejects an unknown command", () => {
    assert.equal(devScript(["nope"]).status, 2);
  });

  it("keeps the infrastructure in Docker and stops the app containers on infra", () => {
    const out = devScript(["infra"]).stdout;
    assert.match(out, /compose\.local\.yml -f \S+compose\.dev\.yml up -d --wait/);
    assert.match(out, /up .*postgres redis floci r2-init migrate data-core/);
    assert.match(out, /stop api workers web edge/);
    assert.doesNotMatch(out, /--volumes|down/);
  });

  it("builds once and runs api and workers from the host env file, without reload on save, on backend", () => {
    const out = devScript(["backend"]).stdout;
    assert.match(out, /run build\n/);
    assert.doesNotMatch(out, /--watch/);
    for (const app of ["api", "workers"]) {
      assert.match(out, new RegExp(`node --env-file=\\S+host-dev\\.env --env-file-if-exists=\\S+host-dev\\.env\\.local apps/${app}/dist/main\\.js`), app);
    }
  });

  it("turns the MSW mocks off on web", () => {
    assert.match(devScript(["web"]).stdout, /VITE_USE_MOCKS=false pnpm dev/);
  });
});
