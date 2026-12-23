import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflowPath = join(root, ".github", "workflows", "ci.yml");
const text = readFileSync(workflowPath, "utf8");
const workflow = parse(text);
const jobs = workflow.jobs ?? {};

const stepsOf = (jobName) => jobs[jobName]?.steps ?? [];
const runsOf = (jobName) =>
  stepsOf(jobName)
    .map((step) => step.run)
    .filter((run) => typeof run === "string")
    .join("\n");
const usesOf = (jobName) =>
  stepsOf(jobName)
    .map((step) => step.uses)
    .filter((uses) => typeof uses === "string");

test("runs on pull requests and on pushes to development", () => {
  const on = workflow.on;
  assert.ok("pull_request" in on, "pull_request trigger");
  assert.deepEqual(on.push.branches, ["development"]);
});

test("defines the expected parallel jobs", () => {
  for (const name of [
    "commits",
    "repo-tooling",
    "backend",
    "rust",
    "frontend",
    "frontend-e2e",
    "generated-files",
    "db-migrations",
  ]) {
    assert.ok(jobs[name], `job ${name}`);
  }
});

test("jobs run in parallel: no job waits on another", () => {
  for (const [name, job] of Object.entries(jobs)) {
    assert.equal(job.needs, undefined, `${name} must not have needs`);
  }
});

test("every job has a timeout so a CI run stays under 15 minutes", () => {
  for (const [name, job] of Object.entries(jobs)) {
    const timeout = job["timeout-minutes"];
    assert.equal(typeof timeout, "number", `${name} timeout-minutes`);
    assert.ok(timeout <= 15, `${name} timeout ${timeout} must be <= 15`);
  }
});

test("workflow cancels superseded runs and uses read-only permissions", () => {
  assert.equal(workflow.concurrency["cancel-in-progress"], true);
  assert.deepEqual(workflow.permissions, { contents: "read" });
});

test("commits job checks every commit of the PR against commitlint and the AI trace guard", () => {
  const job = jobs.commits;
  assert.equal(job.if, "github.event_name == 'pull_request'");
  const checkout = stepsOf("commits").find((step) => step.uses?.startsWith("actions/checkout@"));
  assert.equal(checkout?.with?.["fetch-depth"], 0);
  assert.match(runsOf("commits"), /scripts\/ci-check-commits\.sh "\$BASE_SHA" "\$HEAD_SHA"/);
  const step = stepsOf("commits").find((candidate) => candidate.env?.BASE_SHA);
  assert.equal(step?.env.BASE_SHA, "${{ github.event.pull_request.base.sha }}");
  assert.equal(step?.env.HEAD_SHA, "${{ github.event.pull_request.head.sha }}");
});

test("backend job runs lint, typecheck, format check and tests with Postgres 17 and Redis 7", () => {
  const runs = runsOf("backend");
  for (const command of ["pnpm lint", "pnpm typecheck", "pnpm format:check", "pnpm test"]) {
    assert.ok(runs.includes(command), command);
  }
  assert.match(runs, /pnpm install --frozen-lockfile/);
  assert.equal(jobs.backend.services.postgres.image, "postgres:17");
  assert.equal(jobs.backend.services.redis.image, "redis:7");
  assert.ok(jobs.backend.env.DATABASE_URL, "DATABASE_URL for integration tests");
  assert.ok(jobs.backend.env.REDIS_URL, "REDIS_URL for integration tests");
});

test("rust job runs fmt, clippy and tests with Postgres 17 and Redis 7", () => {
  const runs = runsOf("rust");
  assert.match(runs, /cargo fmt --all -- --check/);
  assert.match(runs, /cargo clippy --workspace --all-targets --locked -- -D warnings/);
  assert.match(runs, /cargo test --workspace --locked/);
  assert.equal(jobs.rust.services.postgres.image, "postgres:17");
  assert.equal(jobs.rust.services.redis.image, "redis:7");
  assert.ok(
    usesOf("rust").some((uses) => uses.startsWith("Swatinem/rust-cache@")),
    "cargo cache",
  );
});

test("frontend job runs lint, typecheck, format check, tests and build", () => {
  const runs = runsOf("frontend");
  for (const command of ["pnpm lint", "pnpm typecheck", "pnpm format:check", "pnpm test", "pnpm build"]) {
    assert.ok(runs.includes(command), command);
  }
});

test("frontend-e2e job installs Chromium, runs Playwright and keeps failure screenshots as an artifact", () => {
  const runs = runsOf("frontend-e2e");
  assert.match(runs, /pnpm exec playwright install --with-deps chromium/);
  assert.match(runs, /pnpm test:e2e/);
  const upload = stepsOf("frontend-e2e").find((step) => step.uses?.startsWith("actions/upload-artifact@"));
  assert.equal(upload?.if, "failure()");
  assert.match(String(upload?.with?.path), /Frontend\/test-results/);
});

test("generated-files job fails when generated output drifts from the committed files", () => {
  assert.match(runsOf("generated-files"), /scripts\/check-generated-drift\.sh/);
});

test("db-migrations job runs the migration round trip test", () => {
  assert.match(runsOf("db-migrations"), /Backend\/db\/tests\/catalog\.test\.sh|db\/tests\/catalog\.test\.sh/);
});

test("db-fact job runs the fact schema and Cost Export plan test in its own job", () => {
  assert.match(runsOf("db-fact"), /Backend\/db\/tests\/fact\.test\.sh/);
});

test("repo-tooling job runs on every event and runs the hook and CI script tests", () => {
  assert.equal(jobs["repo-tooling"].if, undefined);
  const runs = runsOf("repo-tooling");
  assert.match(runs, /pnpm test:hooks/);
  assert.match(runs, /pnpm test:ci/);
  assert.match(runs, /pnpm format:check/);
});

test("pnpm jobs cache the pnpm store through setup-node", () => {
  for (const name of ["backend", "frontend", "frontend-e2e", "commits", "repo-tooling", "generated-files"]) {
    const setupNode = stepsOf(name).find((step) => step.uses?.startsWith("actions/setup-node@"));
    assert.equal(setupNode?.with?.cache, "pnpm", `${name} pnpm cache`);
    assert.ok(setupNode?.with?.["cache-dependency-path"], `${name} cache-dependency-path`);
  }
});

test("every third-party action is pinned to a version tag", () => {
  for (const name of Object.keys(jobs)) {
    for (const uses of usesOf(name)) {
      assert.match(uses, /@(v\d+|[0-9a-f]{40}|stable)$/, `${name}: ${uses}`);
    }
  }
});

test("workflow has no deploy step and no secrets", () => {
  assert.doesNotMatch(text, /secrets\./);
  assert.doesNotMatch(text, /deploy/i);
});

test("ci-local.sh runs every command of every job", () => {
  const script = readFileSync(join(root, "scripts", "ci-local.sh"), "utf8").replaceAll("\\\n", " ");
  const listed = /^JOBS="(.*)"$/m.exec(script)?.[1].split(" ") ?? [];
  assert.deepEqual([...listed].sort(), Object.keys(jobs).sort());

  // Setup the local script does its own way: dependencies, Chromium without system packages, dbmate in its container.
  const setup = /^(pnpm install |pnpm exec playwright install |docker run .*dbmate)/;
  const stepLines = script.split("\n").filter((line) => line.startsWith("step "));
  for (const name of Object.keys(jobs)) {
    const own = stepLines.filter((line) => line.startsWith(`step ${name} `));
    for (const { run } of stepsOf(name)) {
      if (typeof run !== "string" || setup.test(run)) {
        continue;
      }
      const command = name === "commits" ? "scripts/ci-check-commits.sh" : run.trim();
      assert.ok(
        own.some((line) => line.includes(command)),
        `${name}: ${command}`,
      );
    }
    for (const variable of Object.keys(jobs[name].env ?? {})) {
      assert.ok(script.includes(variable), `${name}: ${variable}`);
    }
  }
});
