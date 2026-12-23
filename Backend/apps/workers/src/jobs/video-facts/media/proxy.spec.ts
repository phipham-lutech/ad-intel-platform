import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { probeMedia } from "./measure";
import { failureOfStderr, makeProxy, MAX_ANALYZED_SECONDS, proxyArgs } from "./proxy";
import { TEMP_FILE_PREFIX } from "./temp";
import { ENOENT, ffmpegSync, fakeSpawn, HAS_FFMPEG } from "./test-support";

import type { SpawnFn } from "./ffmpeg-run";

const URL_SOURCE = "https://scontent.example.fbcdn.net/v/secret-video.mp4?oe=1&sig=SECRETSIG";

describe("proxyArgs", () => {
  it("reads the source directly and writes one 480p file, one element per argument", () => {
    const args = proxyArgs(URL_SOURCE, "/tmp/out.mp4");
    expect(args[args.indexOf("-i") + 1]).toBe(URL_SOURCE);
    expect(args).toContain("-nostdin");
    expect(args).toEqual(expect.arrayContaining(["-crf", "28", "-preset", "veryfast", "-b:a", "64k", "-ac", "1"]));
    expect(args).toEqual(expect.arrayContaining(["-t", String(MAX_ANALYZED_SECONDS)]));
    expect(args.some((arg) => arg.startsWith("scale='if(lt(iw,ih)"))).toBe(true);
    expect(args.at(-1)).toBe("/tmp/out.mp4");
    expect(args).toContain("-rw_timeout");
  });

  it("does not set a network timeout for a local file", () => {
    expect(proxyArgs("/data/a.mp4", "/tmp/out.mp4")).not.toContain("-rw_timeout");
  });
});

describe("failureOfStderr", () => {
  it.each([
    ["Server returned 403 Forbidden (access denied)", "source_unavailable"],
    ["Connection refused", "source_unavailable"],
    ["/a/b.mp4: No such file or directory", "source_unavailable"],
    ["Invalid data found when processing input", "unsupported_codec"],
    ["moov atom not found", "unsupported_codec"],
    ["", "unsupported_codec"],
  ])("classifies %j as %s", (stderr, expected) => {
    expect(failureOfStderr(stderr)).toBe(expected);
  });
});

describe("makeProxy with a fake ffmpeg", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "vf-proxy-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("is skipped when ffmpeg is not installed", async () => {
    const { spawn } = fakeSpawn({ error: ENOENT });
    await expect(makeProxy(URL_SOURCE, { dir, timeoutMs: 1000, spawn })).resolves.toEqual({
      kind: "skipped",
      reason: "no_ffmpeg",
    });
  });

  it("kills a hanging ffmpeg and reports a timeout", async () => {
    const { spawn, killed } = fakeSpawn({ hang: true });
    await expect(makeProxy(URL_SOURCE, { dir, timeoutMs: 20, spawn })).resolves.toEqual({
      kind: "failed",
      error: "timeout",
    });
    expect(killed()).toBe(true);
    expect(await readdir(dir)).toEqual([]);
  });

  it("kills ffmpeg when the signal aborts", async () => {
    const { spawn, killed } = fakeSpawn({ hang: true });
    const controller = new AbortController();
    // Abort once ffmpeg runs, not after a fixed delay: on a busy machine the delay can end before makeProxy has made
    // its directory and spawned, and then there is nothing to kill.
    const spawnThenAbort: SpawnFn = (command, args) => {
      const child = spawn(command, args);
      setImmediate(() => {
        controller.abort();
      });
      return child;
    };
    const pending = makeProxy(URL_SOURCE, {
      dir,
      timeoutMs: 10_000,
      spawn: spawnThenAbort,
      signal: controller.signal,
    });
    await expect(pending).resolves.toEqual({ kind: "failed", error: "timeout" });
    expect(killed()).toBe(true);
  });

  it("does not start ffmpeg when the signal is already aborted", async () => {
    const { spawn, calls } = fakeSpawn({});
    const result = await makeProxy(URL_SOURCE, { dir, timeoutMs: 1000, spawn, signal: AbortSignal.abort() });
    expect(result).toEqual({ kind: "failed", error: "timeout" });
    expect(calls).toHaveLength(0);
  });

  it("classifies an HTTP error as source_unavailable and never returns the URL", async () => {
    const { spawn } = fakeSpawn({ stderr: `${URL_SOURCE}: Server returned 403 Forbidden`, code: 1 });
    const result = await makeProxy(URL_SOURCE, { dir, timeoutMs: 1000, spawn });
    expect(result).toEqual({ kind: "failed", error: "source_unavailable" });
    expect(JSON.stringify(result)).not.toContain("SECRETSIG");
  });

  it("classifies a decoding error as unsupported_codec", async () => {
    const { spawn } = fakeSpawn({ stderr: "Invalid data found when processing input", code: 1 });
    await expect(makeProxy("/data/a.mp4", { dir, timeoutMs: 1000, spawn })).resolves.toEqual({
      kind: "failed",
      error: "unsupported_codec",
    });
  });

  it("fails an exit 0 that wrote no file", async () => {
    const { spawn } = fakeSpawn({ code: 0 });
    await expect(makeProxy("/data/a.mp4", { dir, timeoutMs: 1000, spawn })).resolves.toEqual({
      kind: "failed",
      error: "unsupported_codec",
    });
  });

  it.each(["-i evil", "ftp://host/x.mp4", "file:///etc/passwd", "relative/path.mp4", ""])(
    "refuses the source %j without starting ffmpeg",
    async (source) => {
      const { spawn, calls } = fakeSpawn({});
      await expect(makeProxy(source, { dir, timeoutMs: 1000, spawn })).resolves.toEqual({
        kind: "failed",
        error: "source_unavailable",
      });
      expect(calls).toHaveLength(0);
    },
  );
});

(HAS_FFMPEG ? describe : describe.skip)("makeProxy with the real ffmpeg", () => {
  let work: string;
  let dir: string;

  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), "vf-src-"));
    dir = join(work, "proxies");
  });

  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  });

  const source = (name: string, size: string): string => {
    const file = join(work, name);
    ffmpegSync([
      ...["-f", "lavfi", "-i", `testsrc=duration=1:size=${size}:rate=25`],
      ...["-f", "lavfi", "-i", "sine=duration=1"],
      ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file],
    ]);
    return file;
  };

  it("makes a 480p copy of a portrait video, named with the proxy prefix, and cleans it up", async () => {
    const result = await makeProxy(source("portrait.mp4", "1080x1920"), { dir, timeoutMs: 60_000 });
    if (result.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(result)}`);
    expect(result.path.startsWith(join(dir, TEMP_FILE_PREFIX))).toBe(true);
    expect(result.bytes).toBeGreaterThan(0);
    const probe = await probeMedia(result.path);
    expect(probe).toMatchObject({ width: 480, height: 854, hasAudio: true });
    await result.cleanup();
    expect(await readdir(dir)).toEqual([]);
    await expect(result.cleanup()).resolves.toBeUndefined();
  });

  it("does not enlarge a small landscape video and keeps even sizes for odd ones", async () => {
    const small = await makeProxy(source("small.mp4", "320x240"), { dir, timeoutMs: 60_000 });
    if (small.kind !== "ok") throw new Error("expected ok");
    expect(await probeMedia(small.path)).toMatchObject({ width: 320, height: 240 });
    await small.cleanup();
    const odd = await makeProxy(source("odd.mp4", "322x242"), { dir, timeoutMs: 60_000 });
    if (odd.kind !== "ok") throw new Error("expected ok");
    const probe = await probeMedia(odd.path);
    expect(probe.width % 2).toBe(0);
    expect(probe.height % 2).toBe(0);
    await odd.cleanup();
  });

  it("is source_unavailable for a path that does not exist and leaves nothing behind", async () => {
    await expect(makeProxy(join(work, "nope.mp4"), { dir, timeoutMs: 60_000 })).resolves.toEqual({
      kind: "failed",
      error: "source_unavailable",
    });
    expect(await readdir(dir)).toEqual([]);
  });

  it("is unsupported_codec for a file that is not a video and leaves nothing behind", async () => {
    const junk = join(work, "junk.mp4");
    await writeFile(junk, "this is not a video");
    await expect(makeProxy(junk, { dir, timeoutMs: 60_000 })).resolves.toEqual({
      kind: "failed",
      error: "unsupported_codec",
    });
    expect(await readdir(dir)).toEqual([]);
  });
});
