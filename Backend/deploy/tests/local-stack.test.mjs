import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, chmodSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

const deployDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(path, "utf8");
const local = parse(read(join(deployDir, "compose.local.yml")), { merge: true });
const infra = parse(read(join(deployDir, "../docker-compose.yml")));
const prod = parse(read(join(deployDir, "compose.prod.yml")), { merge: true });
const prodEnvExample = read(join(deployDir, "../.env.example"));

const APP_SERVICES = ["api", "workers", "data-core", "web"];
const AFTER_MIGRATE = ["api", "workers", "data-core"];

const envKeys = (service) => Object.keys(service.environment ?? {});

function localScript(args, env = {}) {
  return spawnSync("bash", [join(deployDir, "scripts/local.sh"), ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, LOCAL_DRY_RUN: "1", ENV_FILE: "/nonexistent/.env.local", ...env },
  });
}

describe("docker-compose.yml", () => {
  it("has its own project name, so it never shares volumes with another stack", () => {
    assert.ok(![local.name, prod.name].includes(infra.name), infra.name);
  });

  it("publishes its ports on localhost only", () => {
    for (const [name, service] of Object.entries(infra.services)) {
      for (const port of service.ports ?? []) assert.match(port, /^127\.0\.0\.1:/, `${name} ${port}`);
    }
  });
});

describe("compose.local.yml", () => {
  it("runs the same application services as production, against the real R2 bucket", () => {
    for (const name of [...APP_SERVICES, "migrate", "postgres", "redis"]) assert.ok(local.services[name], name);
    assert.equal(local.services.floci, undefined, "no R2 emulator: the real bucket is used");
    assert.equal(local.services["r2-init"], undefined, "buckets are created on Cloudflare, not at startup");
    assert.ok(local.services.edge, "an edge proxy serves the web and api on one origin");
  });

  it("builds every first-party image from the same Dockerfiles as production", () => {
    for (const name of [...APP_SERVICES, "migrate"]) {
      assert.deepEqual(local.services[name].build, prod.services[name].build, `${name} build section`);
    }
  });

  it("starts the app services only after the migrations finished", () => {
    for (const name of AFTER_MIGRATE) {
      assert.equal(local.services[name].depends_on.migrate.condition, "service_completed_successfully", name);
    }
  });

  it("reads the real R2 settings from Backend/.env, with no local fallback", () => {
    for (const name of ["workers", "data-core"]) {
      const env = local.services[name].environment;
      for (const key of ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_RAW"]) {
        assert.match(String(env[key]), /^\$\{[A-Z0-9_]+:\?/, `${name} ${key} must be required`);
      }
    }
  });

  it("gives every app service the variables production gives it", () => {
    for (const name of AFTER_MIGRATE) {
      const missing = envKeys(prod.services[name]).filter((key) => !envKeys(local.services[name]).includes(key));
      assert.deepEqual(missing, [], `${name} lacks production variables`);
    }
  });

  it("requires Backend/.env for the R2 settings and keeps local defaults for everything else", () => {
    const text = read(join(deployDir, "compose.local.yml"));
    const required = [...text.matchAll(/\$\{([A-Z][A-Z0-9_]*)(:\?)[^}]*\}/g)].map((match) => match[1]);
    assert.ok(
      required.every((name) => name.startsWith("R2_")),
      `unexpected required: ${required.join(",")}`,
    );
  });

  it("uses plain http cookies, which only a local stack may do", () => {
    assert.equal(local.services.api.environment.COOKIE_SECURE, "false");
    assert.equal(prod.services.api.environment.COOKIE_SECURE, undefined, "production keeps the secure default");
  });

  it("binds every published port to localhost only", () => {
    for (const [name, service] of Object.entries(local.services)) {
      for (const port of service.ports ?? []) {
        assert.match(String(port), /^127\.0\.0\.1:/, `${name} publishes ${port} beyond this machine`);
      }
    }
  });

  it("keeps the internal analytics routes off the edge", () => {
    const caddyfile = read(join(deployDir, "caddy/Caddyfile.local"));
    assert.ok(caddyfile.indexOf("@internal") < caddyfile.indexOf("handle {"), "/internal is matched first");
    assert.match(caddyfile, /respond 404/);
  });

  it("pins every third-party image to a version tag", () => {
    for (const [name, service] of Object.entries(local.services)) {
      if (service.build) continue;
      assert.match(service.image, /:\d[\w.-]*$/, `${name} image must be pinned: ${service.image}`);
    }
  });
});

describe("compose.prod.yml application variables", () => {
  it("passes the 2FA key to the api, without which no user can enrol in 2FA", () => {
    assert.match(prod.services.api.environment.TWO_FACTOR_ENCRYPTION_KEY, /^\$\{TWO_FACTOR_ENCRYPTION_KEY:\?/);
  });

  it("passes the optional LLM keys to the api and the workers", () => {
    for (const name of ["api", "workers"]) {
      for (const key of ["GEMINI_API_KEY", "OPENAI_API_KEY", "LLM_GATEWAY_CONFIG_JSON"]) {
        assert.equal(prod.services[name].environment[key], `\${${key}:-}`, `${name}.${key}`);
      }
    }
  });

  it("documents every optional application variable in .env.example", () => {
    for (const key of ["METRICS_TOKEN", "GEMINI_API_KEY", "OPENAI_API_KEY", "ADS_MANAGEMENT_ENABLED"]) {
      assert.match(prodEnvExample, new RegExp(`^${key}=`, "m"), key);
    }
  });
});

describe("local.sh", () => {
  it("rejects an unknown command", () => {
    const result = localScript(["explode"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /usage/i);
  });

  it("builds and waits for health on up", () => {
    const result = localScript(["up"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /up -d --build --remove-orphans --wait/);
  });

  it("deletes the volumes only on reset", () => {
    assert.doesNotMatch(localScript(["down"]).stdout, /--volumes/);
    assert.match(localScript(["reset"]).stdout, /down --remove-orphans --volumes/);
  });

  it("creates the first admin through the api image and passes the password by name only", () => {
    const result = localScript(["admin", "ops@lutech.vn", "Ops"], { ADMIN_PASSWORD: "a-long-local-password" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /run --rm --no-deps -e ADMIN_PASSWORD api node dist\/.*create-admin\.cli\.js/);
    assert.doesNotMatch(result.stdout, /a-long-local-password/);
  });

  it("reads an env file when one exists", () => {
    const dir = mkdtempSync(join(tmpdir(), "adintel-local-test-"));
    const file = join(dir, ".env.local");
    writeFileSync(file, "LOCAL_HTTP_PORT=18080\n");
    chmodSync(file, 0o600);
    const result = spawnSync("bash", [join(deployDir, "scripts/local.sh"), "ps"], {
      encoding: "utf8",
      env: { PATH: `${fakeDocker(dir)}:${process.env.PATH}`, ENV_FILE: file },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(read(join(dir, "calls.log")), new RegExp(`--env-file ${file}`));
  });
});

function fakeDocker(dir) {
  const bin = join(dir, "bin");
  spawnSync("mkdir", ["-p", bin]);
  writeFileSync(join(bin, "docker"), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >>"${dir}/calls.log"\n`);
  chmodSync(join(bin, "docker"), 0o755);
  return bin;
}
