import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { parse } from "yaml";

const here = dirname(fileURLToPath(import.meta.url));
const deployDir = join(here, "..");
const backendDir = join(deployDir, "..");
const repoDir = join(backendDir, "..");

const read = (path) => readFileSync(path, "utf8");
const compose = parse(read(join(deployDir, "compose.prod.yml")), { merge: true });
const envExample = read(join(deployDir, "../.env.example"));

const SECRET_KEY = /(PASSWORD|SECRET|TOKEN|ENCRYPTION_KEY|ACCESS_KEY)/;
const ONE_SHOT = new Set(["migrate"]);
const APP_SERVICES = ["api", "workers", "data-core", "web"];
const DOCKERFILES = {
  api: join(backendDir, "apps/api/Dockerfile"),
  workers: join(backendDir, "apps/workers/Dockerfile"),
  "data-core": join(backendDir, "crates/data-core/Dockerfile"),
  migrate: join(backendDir, "db/Dockerfile"),
  backup: join(deployDir, "backup/Dockerfile"),
  web: join(repoDir, "Frontend/Dockerfile"),
};

const envKeys = new Set(
  envExample
    .split("\n")
    .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
    .map((line) => line.split("=")[0]),
);

function interpolations(text) {
  const found = [];
  for (const match of text.matchAll(/\$\{([A-Z][A-Z0-9_]*)(:?[-?][^}]*)?\}/g)) {
    found.push({ name: match[1], modifier: match[2] ?? "" });
  }
  return found;
}

function stageInstructions(dockerfile) {
  return dockerfile
    .replace(/\\\n/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

function lastStage(dockerfile) {
  const lines = stageInstructions(dockerfile);
  const from = lines.map((line, index) => (/^FROM\s/i.test(line) ? index : -1)).filter((index) => index >= 0);
  return lines.slice(from.at(-1));
}

function scratchDir() {
  return mkdtempSync(join(tmpdir(), "adintel-deploy-test-"));
}

function envFile(mode) {
  const file = join(scratchDir(), ".env");
  writeFileSync(file, "A=1\n");
  chmodSync(file, mode);
  return file;
}

function run(script, args, env = {}) {
  return spawnSync("bash", [join(deployDir, script), ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, ...env },
  });
}

describe("compose.prod.yml", () => {
  it("declares the production topology", () => {
    assert.deepEqual(Object.keys(compose.services).sort(), [
      "api",
      "backup",
      "data-core",
      "migrate",
      "postgres",
      "redis",
      "web",
      "workers",
    ]);
  });

  it("publishes only the web port, on localhost, for the host nginx", () => {
    for (const [name, service] of Object.entries(compose.services)) {
      if (name === "web") {
        assert.deepEqual(service.ports, ["127.0.0.1:${WEB_HOST_PORT:-8083}:8080"]);
      } else {
        assert.equal(service.ports, undefined, `${name} must not publish host ports`);
      }
    }
  });

  it("restarts and health-checks every long running service", () => {
    for (const [name, service] of Object.entries(compose.services)) {
      if (ONE_SHOT.has(name)) {
        assert.equal(service.restart, "no", `${name} is a one-shot job`);
        continue;
      }
      assert.equal(service.restart, "unless-stopped", `${name} restart policy`);
      if (!service.build) assert.ok(service.healthcheck?.test, `${name} needs a healthcheck`);
    }
  });

  it("pins every third-party image to a version tag", () => {
    for (const [name, service] of Object.entries(compose.services)) {
      if (service.build) continue;
      assert.match(service.image, /:\d[\w.-]*$/, `${name} image must be pinned: ${service.image}`);
    }
  });

  it("builds first-party images from the repository with a release tag", () => {
    for (const name of [...APP_SERVICES, "migrate", "backup"]) {
      const service = compose.services[name];
      assert.ok(service.build, `${name} has a build section`);
      assert.match(service.image, /\$\{ADINTEL_IMAGE_PREFIX/, `${name} image uses the registry prefix`);
      assert.match(service.image, /\$\{ADINTEL_TAG/, `${name} image carries the release tag`);
    }
  });

  it("never hardcodes a secret value", () => {
    for (const [name, service] of Object.entries(compose.services)) {
      const environment = service.environment ?? {};
      for (const [key, value] of Object.entries(environment)) {
        if (SECRET_KEY.test(key)) {
          assert.match(String(value), /^\$\{[A-Z0-9_]+(:?[-?][^}]*)?\}$/, `${name}.${key} must come from the env file`);
        }
      }
      assert.equal(service.build?.args, undefined, `${name} must not take build args that could carry secrets`);
      for (const value of Object.values(environment)) {
        assert.doesNotMatch(String(value), /:\/\/[^:/@$]+:[^$@]+@/, `${name} embeds a literal password in a URL`);
      }
    }
  });

  it("documents every required variable in .env.example", () => {
    const text = read(join(deployDir, "compose.prod.yml"));
    const generated = new Set(["ADINTEL_TAG"]);
    for (const { name, modifier } of [...interpolations(text)]) {
      if (generated.has(name)) continue;
      if (modifier.startsWith(":?") || modifier === "") {
        assert.ok(envKeys.has(name), `${name} is required by compose but missing from .env.example`);
      }
    }
  });

  it("runs migrations before any app service starts", () => {
    for (const name of ["api", "workers", "data-core"]) {
      assert.equal(compose.services[name].depends_on.migrate.condition, "service_completed_successfully");
    }
    assert.equal(compose.services.migrate.depends_on.postgres.condition, "service_healthy");
  });

  it("hardens the first-party application containers", () => {
    for (const name of ["api", "workers", "data-core"]) {
      const service = compose.services[name];
      assert.ok(service.cap_drop?.includes("ALL"), `${name} drops capabilities`);
      assert.ok(service.security_opt?.includes("no-new-privileges:true"), `${name} no-new-privileges`);
      assert.equal(service.read_only, true, `${name} read-only root filesystem`);
    }
  });

  it("rotates container logs", () => {
    for (const [name, service] of Object.entries(compose.services)) {
      assert.equal(service.logging?.options?.["max-size"], "10m", `${name} log rotation`);
    }
  });

  it("keeps redis durable because the ingest stream is the hand-off to data-core", () => {
    const command = JSON.stringify(compose.services.redis.command);
    assert.match(command, /--appendonly yes/);
    assert.match(command, /requirepass/);
  });

  it("gives postgres memory settings for the month-wide analytics queries", () => {
    const { command, shm_size: shm } = compose.services.postgres;
    assert.equal(command[0], "postgres");
    const settings = command.filter((part) => part !== "-c").slice(1);
    assert.deepEqual(
      settings.map((setting) => setting.split("=")[0]),
      ["shared_buffers", "effective_cache_size", "maintenance_work_mem", "max_wal_size", "random_page_cost"],
    );
    assert.equal(shm, "1gb", "parallel queries share their hash tables through /dev/shm");
  });

  it("keeps the redis password out of the container command line", () => {
    const command = JSON.stringify(compose.services.redis.command);
    assert.doesNotMatch(command, /--requirepass/);
    assert.doesNotMatch(command, /\$\{REDIS_PASSWORD/);
    assert.match(command, /redis-server -/);
  });

  it("keeps postgres and redis off the edge network that web shares", () => {
    assert.deepEqual(compose.services.postgres.networks, ["backend"]);
    assert.deepEqual(compose.services.redis.networks, ["backend"]);
    assert.deepEqual(compose.services.web.networks, ["edge"]);
    for (const name of ["api", "data-core"]) assert.ok(compose.services[name].networks.includes("edge"), name);
  });

  it("persists state in named volumes only", () => {
    assert.deepEqual(Object.keys(compose.volumes).sort(), ["backup-spool", "postgres-data", "redis-data"]);
  });
});

describe(".env.example", () => {
  it("contains placeholders only, never a live secret", () => {
    for (const line of envExample.split("\n")) {
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
      if (!match || !SECRET_KEY.test(match[1])) continue;
      assert.match(match[2], /^(CHANGE_ME[A-Z_]*)?$/, `${match[1]} must be a placeholder`);
    }
  });

  it("is committable while the real env file stays ignored", () => {
    const check = (file) => spawnSync("git", ["check-ignore", "-q", file], { cwd: repoDir });
    assert.equal(check("Backend/.env").status, 0, "Backend/.env must be ignored");
    assert.equal(check("Backend/.env.example").status, 1, ".env.example must be tracked");
  });
});

describe("Dockerfiles", () => {
  for (const [name, path] of Object.entries(DOCKERFILES)) {
    describe(name, () => {
      it("exists", () => {
        assert.ok(existsSync(path), `${path} is missing`);
      });

      it("pins base images and carries no secret build args", () => {
        const text = read(path);
        for (const match of text.matchAll(/^ARG\s+(\w*IMAGE\w*)=(.+)$/gm)) {
          assert.match(match[2], /:\d[\w.-]*(@sha256:[0-9a-f]{64})?(\s|$)/, `${match[1]} must be pinned`);
        }
        for (const line of stageInstructions(text)) {
          if (/^(ARG|ENV)\s/i.test(line)) assert.doesNotMatch(line, SECRET_KEY, `secret-like name in: ${line}`);
          assert.doesNotMatch(line, /^(COPY|ADD)\s.*\.env/i, `must not copy env files: ${line}`);
        }
      });

      it("runs as a non-root user and declares a health check", () => {
        const final = lastStage(read(path)).join("\n");
        assert.match(final, /^USER\s+(?!root\b)(?!0\b)\S+/m, "final stage needs a non-root USER");
        if (name !== "migrate") assert.match(final, /^HEALTHCHECK\s/m, "final stage needs a HEALTHCHECK");
      });
    });
  }

  it("ignores env files and build output in the build contexts", () => {
    for (const file of [join(backendDir, ".dockerignore"), join(repoDir, "Frontend/.dockerignore")]) {
      const lines = read(file).split("\n");
      assert.ok(lines.includes(".env*") || lines.includes("**/.env*"), `${file} must ignore .env*`);
      assert.ok(lines.includes("**/node_modules"), `${file} must ignore node_modules`);
    }
  });
});

describe("web nginx.conf", () => {
  const conf = read(join(repoDir, "Frontend/nginx.conf"));

  it("keeps /internal off the public origin", () => {
    assert.match(conf, /location = \/internal \{\s*return 404;/);
    assert.match(conf, /location \^~ \/internal\/ \{\s*return 404;/);
  });

  it("routes by path to api, data-core and the SPA", () => {
    assert.match(conf, /set \$api api:3000;/);
    assert.match(conf, /set \$data_core data-core:8081;/);
    assert.match(conf, /location \^~ \/api\/export\/ \{\s*proxy_pass http:\/\/\$data_core;/);
    assert.match(conf, /location \^~ \/api\/v1\/ \{\s*proxy_pass http:\/\/\$api;/);
    assert.match(conf, /location = \/healthz \{\s*proxy_pass http:\/\/\$api;/);
    assert.match(conf, /try_files \$uri \/index\.html;/);
  });

  it("passes the caller address on without appending its own peer", () => {
    assert.match(conf, /proxy_set_header X-Forwarded-For \$client_ip;/);
    assert.doesNotMatch(conf, /\$proxy_add_x_forwarded_for/);
  });

  it("does not write credentials into the access log", () => {
    const format = /log_format[^;]+;/.exec(conf)[0];
    assert.doesNotMatch(format, /\$(http_(x_api_key|authorization|cookie)|sent_http_set_cookie)/);
  });
});

describe("host nginx site", () => {
  const site = read(join(deployDir, "nginx/ads-analytics.lutech.vn.conf"));

  it("proxies to the port that compose.prod.yml publishes by default", () => {
    assert.match(site, /proxy_pass http:\/\/127\.0\.0\.1:8083;/);
    assert.match(envExample, /^WEB_HOST_PORT=8083$/m);
  });

  it("replaces X-Forwarded-For, so a caller cannot forge an allowed Cost Export address", () => {
    assert.match(site, /proxy_set_header X-Forwarded-For \$remote_addr;/);
    assert.doesNotMatch(site, /\$proxy_add_x_forwarded_for/);
  });
});

describe("apply-lifecycle.sh", () => {
  const print = (kind, env = {}) => {
    const result = run("backup/apply-lifecycle.sh", ["--print", kind], env);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };

  it("expires Raw Payloads after 60 days by default", () => {
    const [rule] = print("raw").Rules;
    assert.equal(rule.Status, "Enabled");
    assert.equal(rule.Expiration.Days, 60);
    assert.deepEqual(rule.Filter, { Prefix: "raw/" });
    assert.equal(rule.AbortIncompleteMultipartUpload.DaysAfterInitiation, 7);
  });

  it("expires daily backups after the retention window", () => {
    const [rule] = print("backup", { BACKUP_RETENTION_DAYS: "21" }).Rules;
    assert.equal(rule.Expiration.Days, 21);
    assert.equal(rule.Filter.Prefix, "postgres/");
  });

  const applied = (rawBucket, backupBucket) => {
    const bin = scratchDir();
    const calls = join(bin, "calls.log");
    writeFileSync(join(bin, "aws"), `#!/usr/bin/env bash\nprintf '%s\\0' "$6" "$8" >>"${calls}"\n`);
    chmodSync(join(bin, "aws"), 0o755);
    const result = run("backup/apply-lifecycle.sh", [], {
      PATH: `${bin}:${process.env.PATH}`,
      R2_ENDPOINT: "https://r2.example.test",
      R2_ADMIN_ACCESS_KEY_ID: "id",
      R2_ADMIN_SECRET_ACCESS_KEY: "secret",
      R2_BUCKET_RAW: rawBucket,
      R2_BUCKET_BACKUP: backupBucket,
    });
    assert.equal(result.status, 0, result.stderr);
    const values = read(calls).split("\0").slice(0, -1);
    const prefixes = (json) => JSON.parse(json).Rules.map((rule) => rule.Filter.Prefix);
    return values.flatMap((bucket, i) => (i % 2 ? [] : [[bucket, prefixes(values[i + 1])]]));
  };

  it("sets both rules in one call when raw and backup share a bucket", () => {
    assert.deepEqual(applied("shared", "shared"), [["shared", ["raw/", "postgres/"]]]);
  });

  it("gives each bucket its own rule when they are separate", () => {
    assert.deepEqual(applied("a", "b"), [
      ["a", ["raw/"]],
      ["b", ["postgres/"]],
    ]);
  });

  it("rejects a retention window that is not a positive integer", () => {
    const result = run("backup/apply-lifecycle.sh", ["--print", "raw"], { RAW_RETENTION_DAYS: "0" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /RAW_RETENTION_DAYS/);
  });
});

describe("backup scheduling", () => {
  const delay = (target, now) => {
    const result = spawnSync(
      "bash",
      ["-c", `. "${join(deployDir, "backup/lib.sh")}"; seconds_until "${target}" "${now}"`],
      { encoding: "utf8", env: { PATH: process.env.PATH } },
    );
    assert.equal(result.status, 0, result.stderr);
    return Number(result.stdout.trim());
  };

  it("waits until the next occurrence of the configured time", () => {
    assert.equal(delay("03:30", "03:00:00"), 1800);
    assert.equal(delay("03:30", "04:00:00"), 23.5 * 3600);
    assert.equal(delay("03:30", "03:30:00"), 86400);
    assert.equal(delay("00:05", "23:59:30"), 330);
  });

  it("rejects a malformed time", () => {
    const result = spawnSync("bash", ["-c", `. "${join(deployDir, "backup/lib.sh")}"; seconds_until 25:99 00:00:00`], {
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
  });
});

describe("latest backup selection", () => {
  const latest = (listing) => {
    const result = spawnSync("bash", ["-c", `. "${join(deployDir, "backup/lib.sh")}"; latest_backup_key`], {
      encoding: "utf8",
      env: { PATH: process.env.PATH },
      input: listing,
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };

  it("picks the newest dump by its timestamp, not the key that sorts last as text", () => {
    const listing = [
      "2026-12-01 10:00:00 1000 postgres/predeploy/adintel-20261201T030000Z-before-v1.dump",
      "2026-12-01 10:00:01 80 postgres/predeploy/adintel-20261201T030000Z-before-v1.dump.sha256",
      "2026-12-13 10:30:00 2000 postgres/daily/adintel-20261213T033000Z.dump",
      "2026-12-13 10:30:01 80 postgres/daily/adintel-20261213T033000Z.dump.sha256",
      "2026-12-12 10:30:00 2000 postgres/daily/adintel-20261212T033000Z.dump",
    ].join("\n");
    assert.equal(latest(listing), "postgres/daily/adintel-20261213T033000Z.dump");
  });

  it("returns a newer pre-deploy dump when it is the newest", () => {
    const listing = [
      "2026-12-13 10:30:00 2000 postgres/daily/adintel-20261213T033000Z.dump",
      "2026-12-13 15:00:00 2000 postgres/predeploy/adintel-20261213T080000Z-before-v2.dump",
    ].join("\n");
    assert.equal(latest(listing), "postgres/predeploy/adintel-20261213T080000Z-before-v2.dump");
  });

  it("prints nothing when there is no dump", () => {
    assert.equal(latest("2026-12-13 10:30:01 80 postgres/daily/x.dump.sha256\n"), "");
  });
});

describe("restore.sh", () => {
  const restore = read(join(deployDir, "backup/restore.sh"));

  it("restores atomically and never cleans the live schema in place", () => {
    assert.doesNotMatch(restore, /pg_restore[^\n]*--clean/);
    for (const line of restore.split("\n").filter((text) => /^\s*pg_restore\s/.test(text))) {
      assert.match(line, /--single-transaction/, `pg_restore must run in one transaction: ${line}`);
    }
  });

  it("swaps a fully restored database in for the live one", () => {
    assert.match(restore, /RENAME TO/);
    assert.match(restore, /latest_backup_key/);
  });

  it("picks the restore tool from the content of a piped dump, whatever its name says", () => {
    const sql = "CREATE TABLE apps (id int);\n-- PostgreSQL database dump complete\n";
    const custom = "PGDMP\u0001\n\\c compressed bytes that look like a connect command\n";
    const cases = [
      ["plain.sql", sql, "psql"],
      ["plain.sql.gz", gzipSync(sql), "psql"],
      ["custom.sql", custom, "pg_restore"],
      ["custom.dump", custom, "pg_restore"],
      ["custom.sql.gz", gzipSync(custom), "pg_restore"],
    ];
    for (const [name, input, tool] of cases) {
      const bin = scratchDir();
      const loads = join(bin, "loads.log");
      writeFileSync(
        join(bin, "psql"),
        `#!/usr/bin/env bash\ncase "$*" in *--file*) echo psql >>"${loads}" ;; *) echo 1 ;; esac\n`,
      );
      writeFileSync(join(bin, "pg_restore"), `#!/usr/bin/env bash\necho pg_restore >>"${loads}"\n`);
      for (const command of ["psql", "pg_restore"]) chmodSync(join(bin, command), 0o755);
      const result = spawnSync("bash", [join(deployDir, "backup/restore.sh"), "--stdin", name], {
        encoding: "utf8",
        input,
        env: {
          PATH: `${bin}:${process.env.PATH}`,
          PGHOST: "db",
          PGUSER: "u",
          PGPASSWORD: "p",
          PGDATABASE: "adintel",
          BACKUP_SPOOL_DIR: bin,
        },
      });
      assert.equal(result.status, 0, `${name}: ${result.stderr}`);
      assert.equal(read(loads), `${tool}\n`, name);
      assert.deepEqual(readdirSync(bin).sort(), ["loads.log", "pg_restore", "psql"], "leaves no dump behind");
    }
  });
});

describe("SQL dump check", () => {
  const TRAILER = "--\n-- PostgreSQL database dump complete\n--\n";
  const check = (sql) => {
    const file = join(scratchDir(), "dump.sql");
    writeFileSync(file, sql);
    return spawnSync("bash", ["-c", `. "${join(deployDir, "backup/lib.sh")}"; check_sql_dump "${file}"`], {
      encoding: "utf8",
      env: { PATH: process.env.PATH },
    });
  };

  it("accepts a complete pg_dump file", () => {
    const result = check(`\\restrict abc\nCREATE TABLE apps (id int);\n${TRAILER}\n\\unrestrict abc\n`);
    assert.equal(result.status, 0, result.stderr);
  });

  it("rejects a file cut short, which psql would otherwise load as far as it goes", () => {
    const result = check("COPY apps (id) FROM stdin;\n1\n");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /incomplete/);
  });

  it("rejects a file that connects to a database of its own", () => {
    for (const command of ["\\connect adintel", "\\c adintel", "\\connect -reuse-previous=on \"dbname='adintel'\""]) {
      const result = check(`${command}\nCREATE TABLE apps (id int);\n${TRAILER}`);
      assert.notEqual(result.status, 0, command);
      assert.match(result.stderr, /connect/);
    }
  });
});

describe("backup-health.sh", () => {
  const health = (status, now, started = String(now)) => {
    const file = join(scratchDir(), "status");
    writeFileSync(file, status);
    return run("backup/backup-health.sh", [], {
      BACKUP_STATUS_FILE: file,
      NOW_EPOCH: String(now),
      BACKUP_STARTED_EPOCH: String(started),
    }).status;
  };

  it("is healthy right after a successful backup", () => {
    assert.equal(health("last_success_epoch=1000000\n", 1000000 + 3600), 0);
  });

  it("turns unhealthy when the last success is older than 26 hours", () => {
    assert.equal(health("last_success_epoch=1000000\n", 1000000 + 27 * 3600), 1);
  });

  it("gives a fresh container one window before the first backup is due", () => {
    assert.equal(health("", 5000000, 5000000 - 3600), 0);
    assert.equal(health("", 5000000, 5000000 - 27 * 3600), 1);
  });
});

describe("deploy.sh", () => {
  const dry = (args, env = {}) =>
    run("scripts/deploy.sh", args, { DEPLOY_DRY_RUN: "1", ADINTEL_RELEASE_TAG: "abc123", ...env });

  it("refuses to run without an env file", () => {
    const result = dry(["up"], { ENV_FILE: "/nonexistent/.env" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /env file/);
  });

  it("refuses an env file readable by group or others", () => {
    const result = dry(["up"], { ENV_FILE: envFile(0o644) });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /chmod 600/);
  });

  it("rejects an unknown command", () => {
    const result = dry(["explode"], { ENV_FILE: envFile(0o600) });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /usage/i);
  });

  it("builds, backs up, then starts the stack on up", () => {
    const result = dry(["up"], {
      ENV_FILE: envFile(0o600),
      DEPLOY_DRY_RUN_POSTGRES_UP: "1",
      DEPLOY_STATE_DIR: scratchDir(),
    });
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.split("\n").filter((line) => line.startsWith("+ "));
    const at = (needle) => lines.findIndex((line) => line.includes(needle));
    assert.ok(at(" build") >= 0, "builds images");
    assert.ok(at("backup.sh") > at(" build"), "takes the pre-deploy backup after building");
    assert.ok(at("up -d") > at("backup.sh"), "starts the stack after the backup");
    assert.ok(lines.every((line) => line.includes("ADINTEL_TAG=abc123") || !line.includes("compose")));
  });

  it("builds and starts the stack without a backup on up --no-backup", () => {
    const result = dry(["up", "--no-backup"], {
      ENV_FILE: envFile(0o600),
      DEPLOY_DRY_RUN_POSTGRES_UP: "1",
      DEPLOY_STATE_DIR: scratchDir(),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^\+ .* build/m);
    assert.match(result.stdout, /^\+ .* up -d/m);
    assert.doesNotMatch(result.stdout, /backup\.sh/);
    assert.match(result.stdout, /skipping the pre-deploy backup/);
  });

  it("rejects an unknown option of up before doing anything", () => {
    const result = dry(["up", "--no-bakcup"], { ENV_FILE: envFile(0o600), DEPLOY_DRY_RUN_POSTGRES_UP: "1" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /usage/i);
    assert.doesNotMatch(result.stdout, /^\+ /m);
  });

  it("restarts the stack and says so when a production restore fails", () => {
    const bin = scratchDir();
    const calls = join(bin, "calls.log");
    writeFileSync(
      join(bin, "docker"),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >>"${calls}"\ncase "$*" in *restore.sh*) exit 1 ;; esac\nexit 0\n`,
    );
    chmodSync(join(bin, "docker"), 0o755);
    const result = run("scripts/deploy.sh", ["restore", "--key", "postgres/predeploy/x.dump", "--production"], {
      PATH: `${bin}:${process.env.PATH}`,
      ENV_FILE: envFile(0o600),
      ADINTEL_RELEASE_TAG: "abc123",
      DEPLOY_STATE_DIR: scratchDir(),
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /restore failed/);
    const lines = read(calls).split("\n");
    const at = (needle) => lines.findIndex((line) => line.includes(needle));
    assert.ok(at(" stop ") >= 0, "stops the app services");
    assert.ok(at("up -d") > at("restore.sh"), "brings the stack back up after the failed restore");
  });

  describe("restore --file", () => {
    const DUMP_CONTENT = "SELECT 1;\n";
    const dumpFile = (name) => {
      const file = join(scratchDir(), name);
      writeFileSync(file, DUMP_CONTENT, { mode: 0o600 });
      return file;
    };
    const restoreWithFakeDocker = (args) => {
      const bin = scratchDir();
      const calls = join(bin, "calls.log");
      const received = join(bin, "stdin.log");
      writeFileSync(calls, "");
      writeFileSync(
        join(bin, "docker"),
        `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >>"${calls}"\n` +
          `case "$*" in *restore.sh*) cat >"${received}" ;; esac\nexit 0\n`,
      );
      chmodSync(join(bin, "docker"), 0o755);
      const result = run("scripts/deploy.sh", ["restore", ...args], {
        PATH: `${bin}:${process.env.PATH}`,
        ENV_FILE: envFile(0o600),
        ADINTEL_RELEASE_TAG: "abc123",
        DEPLOY_STATE_DIR: scratchDir(),
      });
      return { result, calls: read(calls).split("\n").filter(Boolean), received };
    };

    it("streams a local dump into a trial restore without touching the app services", () => {
      for (const name of ["prod.sql", "prod.sql.gz", "prod.dump"]) {
        const { result, calls, received } = restoreWithFakeDocker(["--file", dumpFile(name)]);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(calls.length, 1);
        assert.ok(calls[0].endsWith(`restore.sh --stdin ${name}`), calls[0]);
        assert.doesNotMatch(calls[0], /RESTORE_CONFIRM/);
        assert.equal(read(received), DUMP_CONTENT);
      }
    });

    it("stops the app services, restores, then starts them again with --production", () => {
      const { result, calls, received } = restoreWithFakeDocker(["--file", dumpFile("prod.sql"), "--production"]);
      assert.equal(result.status, 0, result.stderr);
      assert.match(calls[0], / stop api workers data-core$/);
      assert.match(calls[1], /RESTORE_CONFIRM=overwrite-production .*restore\.sh --stdin prod\.sql --production$/);
      assert.match(calls[2], / up -d /);
      assert.equal(read(received), DUMP_CONTENT);
    });

    it("rejects bad input before stopping anything", () => {
      const cases = [
        [["--file"], /--file needs/],
        [["--file", "/nonexistent/prod.sql", "--production"], /not found/],
        [["--file", dumpFile("prod.zip"), "--production"], /\.sql/],
        [["--file", dumpFile("prod.sql"), "--key", "postgres/daily/x.dump", "--production"], /--key/],
      ];
      for (const [args, message] of cases) {
        const { result, calls } = restoreWithFakeDocker(args);
        assert.notEqual(result.status, 0, args.join(" "));
        assert.match(result.stderr, message);
        assert.deepEqual(calls, []);
      }
    });
  });

  it("creates the first admin through the api image without echoing the password", () => {
    const result = dry(["create-admin", "ops@lutech.vn", "Ops"], {
      ENV_FILE: envFile(0o600),
      DEPLOY_STATE_DIR: scratchDir(),
      ADMIN_PASSWORD: "a-long-production-password",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /run --rm --no-deps -e ADMIN_PASSWORD api node dist\/.*create-admin\.cli\.js/);
    assert.doesNotMatch(result.stdout, /a-long-production-password/);
  });

  it("manages Cost Consumers through the data-core image", () => {
    const env = { ENV_FILE: envFile(0o600), DEPLOY_STATE_DIR: scratchDir() };
    const args = ["create", "--name", "bi-team", "--ip", "203.0.113.10", "--store", "com.lutech.a"];
    const created = dry(["cost-consumer", ...args], env);
    assert.equal(created.status, 0, created.stderr);
    assert.ok(created.stdout.includes(`run --rm --no-deps data-core cost-consumer ${args.join(" ")}`), created.stdout);

    const bare = dry(["cost-consumer"], env);
    assert.equal(bare.status, 2);
    assert.match(bare.stderr, /cost-consumer create --name/);
  });

  it("rolls back to a named tag without building", () => {
    const result = dry(["rollback", "v1"], { ENV_FILE: envFile(0o600), DEPLOY_STATE_DIR: scratchDir() });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /ADINTEL_TAG=v1/);
    assert.match(result.stdout, /up -d --no-build/);
    assert.doesNotMatch(result.stdout, / build( |$)/);
  });
});

describe("shell scripts", () => {
  const scripts = [
    "backup/lib.sh",
    "backup/backup.sh",
    "backup/restore.sh",
    "backup/backup-loop.sh",
    "backup/backup-health.sh",
    "backup/apply-lifecycle.sh",
    "scripts/deploy.sh",
    "scripts/local.sh",
    "scripts/check-image-secrets.sh",
  ];
  for (const script of scripts) {
    it(`${script} parses and uses strict mode`, () => {
      const path = join(deployDir, script);
      assert.ok(existsSync(path), `${script} is missing`);
      assert.equal(spawnSync("bash", ["-n", path]).status, 0);
      if (!script.endsWith("lib.sh")) assert.match(read(path), /^set -[a-z]*e[a-z]*u|^set -euo pipefail/m);
    });
  }
});

describe("line length", () => {
  const files = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
    );
  const extra = [join(backendDir, "crates/data-core/Dockerfile"), join(repoDir, "Frontend/Dockerfile")];

  for (const file of [...files(deployDir), ...extra]) {
    it(`${file.slice(repoDir.length + 1)} keeps lines within 120 characters`, () => {
      const long = read(file)
        .split("\n")
        .map((line, index) => ({ line: index + 1, width: [...line].length }))
        .filter(({ width }) => width > 120);
      assert.deepEqual(long, []);
    });
  }
});

describe("runbook", () => {
  const runbook = read(join(deployDir, "RUNBOOK.md"));

  it("covers install, deploy, rollback, backup, restore and the deferred VPS acceptance", () => {
    for (const heading of [
      /^## .*Cài mới/m,
      /^## .*Triển khai/m,
      /^## .*Rollback/m,
      /^## .*Backup/m,
      /^## .*Restore/m,
    ]) {
      assert.match(runbook, heading);
    }
    assert.match(runbook, /VPS thật/);
  });
});
