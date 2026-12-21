import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

const deployDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(path, "utf8");
const local = parse(read(join(deployDir, "compose.local.yml")), { merge: true });
const dev = parse(read(join(deployDir, "compose.dev.yml")));
const hostEnv = Object.fromEntries(
  read(join(deployDir, "../.env"))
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

describe("Backend/.env (single source of runtime config)", () => {
  it("uses the same secrets and bucket as the api, workers and data-core containers", () => {
    const keys = {
      api: ["CREDENTIAL_ENCRYPTION_KEY", "TWO_FACTOR_ENCRYPTION_KEY", "DATA_CORE_INTERNAL_TOKEN"],
      workers: ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_RAW"],
    };
    for (const names of Object.values(keys)) {
      for (const key of names) assert.ok(hostEnv[key], `${key} must be set in Backend/.env`);
    }
    const key = Buffer.from(hostEnv.CREDENTIAL_ENCRYPTION_KEY ?? "", "base64");
    assert.equal(key.length, 32, "CREDENTIAL_ENCRYPTION_KEY must be base64 of 32 bytes");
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
    assert.match(out, /up .*postgres redis migrate data-core/);
    assert.match(out, /stop api workers web edge/);
    assert.doesNotMatch(out, /--volumes|down/);
  });

  it("builds once and runs api and workers from the env file, without reload on save, on backend", () => {
    const out = devScript(["backend"]).stdout;
    assert.match(out, /run build\n/);
    assert.doesNotMatch(out, /--watch/);
    for (const app of ["api", "workers"]) {
      assert.match(out, new RegExp(`node --env-file=\\S+ apps/${app}/dist/main\\.js`), app);
    }
  });

  it("defaults its env file to Backend/.env and nothing else", () => {
    const source = read(join(deployDir, "scripts/dev.sh"));
    assert.match(source, /ENV_FILE="\$\{ENV_FILE:-\$BACKEND_DIR\/\.env\}"/);
    assert.doesNotMatch(source, /host-dev/);
  });

  it("turns the MSW mocks off on web", () => {
    assert.match(devScript(["web"]).stdout, /VITE_USE_MOCKS=false pnpm dev/);
  });
});

// Runs a bash snippet with dev.sh sourced, so its functions can be called without starting anything.
function withDevScript(snippet, env = {}) {
  return spawnSync("bash", ["-c", `source "${join(deployDir, "scripts/dev.sh")}"\n${snippet}`], {
    encoding: "utf8",
    timeout: 30_000,
    env: { PATH: process.env.PATH, ENV_FILE: "/nonexistent/.env.local", ...env },
  });
}

describe("dev.sh backend shutdown", () => {
  it("waits until the processes have exited instead of leaving them behind", () => {
    const result = withDevScript(`
      bash -c 'trap "sleep 2; exit 0" TERM; while :; do sleep 0.2; done' & slow=$!
      bash -c 'trap "sleep 1; exit 0" TERM; while :; do sleep 0.2; done' & quick=$!
      sleep 0.5
      start=$SECONDS
      stop_processes "$slow" "$quick"
      alive=0
      for pid in "$slow" "$quick"; do if kill -0 "$pid" 2>/dev/null; then alive=1; fi; done
      echo "alive=$alive elapsed=$((SECONDS - start))"
    `);
    assert.equal(result.status, 0, result.stderr);
    const [, alive, elapsed] = /alive=(\d) elapsed=(\d+)/.exec(result.stdout) ?? [];
    assert.equal(alive, "0", "both processes are gone when it returns");
    assert.ok(Number(elapsed) >= 2, `it waited for the slow one (${elapsed}s)`);
  });

  it("kills what is still running once the timeout has passed", () => {
    const result = withDevScript(
      `
      bash -c 'trap "" TERM; while :; do sleep 0.2; done' & stubborn=$!
      sleep 0.5
      stop_processes "$stubborn"
      if kill -0 "$stubborn" 2>/dev/null; then echo alive=1; else echo alive=0; fi
    `,
      { LOCAL_STOP_TIMEOUT: "1" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /alive=0/);
    assert.match(result.stderr, /killing what is still running/);
  });

  it("returns at once when there is nothing to stop", () => {
    assert.equal(withDevScript("stop_processes").status, 0);
  });
});

describe("dev.sh backend start", () => {
  const backendDir = join(deployDir, "..");

  // A process that looks like the workers of a checkout: its command line has apps/workers/dist/main.js and it runs in
  // the given directory.
  const fakeWorker = (cwd) => {
    const child = spawn("bash", ["-c", 'exec -a "node apps/workers/dist/main.js" sleep 30'], { cwd, stdio: "ignore" });
    return new Promise((resolve) => setTimeout(() => resolve(child), 300));
  };

  it("sees api or workers of this checkout that are still running, and refuses to start next to them", async () => {
    const mine = await fakeWorker(backendDir);
    const elsewhere = await fakeWorker(tmpdir());
    try {
      const found = withDevScript("backend_pids_running").stdout.split(/\s+/);
      assert.ok(found.includes(String(mine.pid)), "the worker started in Backend/ is reported");
      assert.ok(!found.includes(String(elsewhere.pid)), "a worker of another directory is not");

      const refused = withDevScript("refuse_if_backend_running");
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, new RegExp(`still running \\(PID [^)]*${mine.pid}`));
      assert.match(refused.stderr, /kill /);
    } finally {
      mine.kill("SIGKILL");
      elsewhere.kill("SIGKILL");
    }
  });

  it("starts when none of them is running", async () => {
    const elsewhere = await fakeWorker(tmpdir());
    try {
      const result = withDevScript("backend_pids_running");
      assert.ok(!result.stdout.split(/\s+/).includes(String(elsewhere.pid)));
    } finally {
      elsewhere.kill("SIGKILL");
    }
  });
});
