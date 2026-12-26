import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

const deployDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const composeFile = (name) => join(deployDir, name);

const NGINX = `LISTEN 0 511 0.0.0.0:80 0.0.0.0:* users:(("nginx",pid=10,fd=6))`;
const listen = (address, process = `users:(("node",pid=42,fd=19))`) => `LISTEN 0 4096 ${address} 0.0.0.0:* ${process}`;

function host({ ss = [NGINX], containers = [], env = "A=1", site, ssExit = 0, dockerExit = 0 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "adintel-ports-test-"));
  const fake = (name, body) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  writeFileSync(join(dir, "ss.txt"), `${ss.join("\n")}\n`);
  writeFileSync(join(dir, "containers.txt"), containers.map((line) => `${line}\n`).join(""));
  writeFileSync(join(dir, ".env"), `${env}\n`, { mode: 0o600 });
  if (site) writeFileSync(join(dir, "site.conf"), site);
  fake("ss", `cat "${dir}/ss.txt"; exit ${ssExit}`);
  fake(
    "docker",
    `printf '%s\\n' "$*" >>"${dir}/calls.log"\n[ "$1" = ps ] && cat "${dir}/containers.txt"\nexit ${dockerExit}`,
  );
  return {
    dir,
    run: (script, args = [], extra = {}) =>
      spawnSync("bash", [join(deployDir, "scripts", script), ...args], {
        encoding: "utf8",
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          ENV_FILE: join(dir, ".env"),
          NGINX_SITE: join(dir, "site.conf"),
          ...extra,
        },
      }),
  };
}

const check = (options, args, extra) => host(options).run("check-ports.sh", args, extra);

describe("check-ports.sh", () => {
  it("passes on a free port and lists what is in use", () => {
    const result = check();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /80 +0\.0\.0\.0 +nginx\/10/);
    assert.match(result.stdout, /OK +WEB_HOST_PORT=8080 \(free\)/);
  });

  for (const address of ["127.0.0.1:8080", "0.0.0.0:8080", "*:8080", "[::]:8080", "[::ffff:127.0.0.1]:8080"]) {
    it(`reports the process listening on ${address}`, () => {
      const result = check({ ss: [NGINX, listen(address), listen("127.0.0.1:8081")] });
      assert.equal(result.status, 1);
      assert.match(result.stdout, /TAKEN WEB_HOST_PORT=8080 by node\/42 .*next free port: 8082/);
      assert.match(result.stderr, /proxy_pass/);
    });
  }

  it("ignores listeners that do not block 127.0.0.1", () => {
    const others = ["127.0.0.53%lo:8080", "10.0.0.5:8080", "[::1]:8080", "0.0.0.0:18080", "0.0.0.0:80"];
    const result = check({ ss: others.map((address) => listen(address)) });
    assert.equal(result.status, 0, result.stdout);
  });

  it("still reports a port whose process name is hidden without sudo", () => {
    const result = check({ ss: [listen("0.0.0.0:8080", "")] });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /TAKEN .* by unknown on/);
  });

  it("accepts the port while this stack holds it, so a redeploy works", () => {
    const result = check({
      ss: [listen("127.0.0.1:8080", `users:(("docker-proxy",pid=7,fd=4))`)],
      containers: ["adintel-web-1|adintel|127.0.0.1:8080->8080/tcp"],
    });
    assert.equal(result.status, 0, result.stdout);
    assert.match(result.stdout, /already held by this stack: adintel-web-1/);
  });

  it("names another container on the port, even without a visible listener", () => {
    const result = check({ containers: ["shop-web-1|shop|0.0.0.0:8080->80/tcp, [::]:8080->80/tcp"] });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /TAKEN WEB_HOST_PORT=8080 by container shop-web-1/);
  });

  it("reads the port from the env file, and from the shell first", () => {
    const options = { ss: [listen("0.0.0.0:8080")], env: 'WEB_HOST_PORT="9090" # web' };
    assert.match(check(options).stdout, /OK +WEB_HOST_PORT=9090/);
    assert.equal(check(options, [], { WEB_HOST_PORT: "8080" }).status, 1);
  });

  it("warns when the installed nginx site proxies to another port", () => {
    const site = "location / {\n    proxy_pass http://127.0.0.1:8080;\n}\n";
    assert.match(check({ site, env: "WEB_HOST_PORT=9090" }).stdout, /WARN .*port 8080, but WEB_HOST_PORT is 9090/);
    assert.doesNotMatch(check({ site }).stdout, /WARN/);
  });

  it("fails instead of calling a port free when it could not look", () => {
    for (const options of [{ ssExit: 1 }, { dockerExit: 1 }, { env: "WEB_HOST_PORT=80a" }]) {
      const result = check(options);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /^check-ports: /m);
      assert.doesNotMatch(result.stdout, /OK/);
    }
  });

  for (const name of ["compose.prod.yml", "compose.local.yml"]) {
    it(`covers every port published by ${name}`, () => {
      const services = Object.values(parse(readFileSync(composeFile(name), "utf8"), { merge: true }).services);
      const published = services.flatMap((service) => service.ports ?? []);
      const result = check({}, ["--quiet"], { COMPOSE_FILES: composeFile(name) });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.match(/^ +OK/gm).length, published.length);
    });
  }

  it("stops deploy.sh up before anything is built", () => {
    const machine = host({ ss: [listen("0.0.0.0:8080")] });
    const env = { ADINTEL_RELEASE_TAG: "abc123", DEPLOY_STATE_DIR: join(machine.dir, "state") };
    const result = machine.run("deploy.sh", ["up"], env);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /TAKEN WEB_HOST_PORT=8080/);
    assert.doesNotMatch(readFileSync(join(machine.dir, "calls.log"), "utf8"), / (build|up) /);
    assert.equal(existsSync(join(machine.dir, "state")), false);
  });
});
