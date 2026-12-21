import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TEMP_FILE_PREFIX, sweepTempDir, videoFactsTempDir } from "./temp";

describe("sweepTempDir", () => {
  let dir: string;
  const NOW = new Date("2026-12-21T10:00:00Z");

  const make = async (name: string, ageMs: number): Promise<void> => {
    const path = join(dir, name);
    await writeFile(path, "x");
    const when = new Date(NOW.getTime() - ageMs);
    await utimes(path, when, when);
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "vf-sweep-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("removes proxy files older than the limit and keeps newer ones", async () => {
    await make(`${TEMP_FILE_PREFIX}old.mp4`, 2 * 3_600_000);
    await make(`${TEMP_FILE_PREFIX}fresh.mp4`, 60_000);
    const result = await sweepTempDir(dir, 3_600_000, NOW);
    expect(result).toEqual({ removed: 1 });
    expect(await readdir(dir)).toEqual([`${TEMP_FILE_PREFIX}fresh.mp4`]);
  });

  it("never touches a file without the proxy prefix, however old", async () => {
    await make("notes.txt", 48 * 3_600_000);
    await make(`other-${TEMP_FILE_PREFIX}x.mp4`, 48 * 3_600_000);
    const result = await sweepTempDir(dir, 1_000, NOW);
    expect(result).toEqual({ removed: 0 });
    expect((await readdir(dir)).sort()).toEqual(["notes.txt", `other-${TEMP_FILE_PREFIX}x.mp4`]);
  });

  it("keeps a file exactly at the limit", async () => {
    await make(`${TEMP_FILE_PREFIX}edge.mp4`, 3_600_000);
    expect(await sweepTempDir(dir, 3_600_000, NOW)).toEqual({ removed: 0 });
  });

  it("does not throw when the directory does not exist", async () => {
    await expect(sweepTempDir(join(dir, "missing"), 1_000, NOW)).resolves.toEqual({ removed: 0 });
  });
});

describe("videoFactsTempDir", () => {
  it("returns a directory under the system temp dir and creates it", async () => {
    const dir = videoFactsTempDir();
    expect(dir.startsWith(tmpdir())).toBe(true);
    expect(dir.endsWith("adintel-video-facts")).toBe(true);
    await expect(readdir(dir)).resolves.toBeDefined();
  });
});
