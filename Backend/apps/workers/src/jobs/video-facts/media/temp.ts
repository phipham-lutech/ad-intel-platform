import { mkdirSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const TEMP_FILE_PREFIX = "adintel-vf-";
const TEMP_DIR_NAME = "adintel-video-facts";

export function videoFactsTempDir(): string {
  const dir = join(tmpdir(), TEMP_DIR_NAME);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    // The proxy step reports an unusable directory; the path itself is still the right one to return.
  }
  return dir;
}

// Removes proxy files left behind by a worker that died before its cleanup ran (SIGKILL, OOM). Only files with the
// proxy prefix are touched, and a file that vanishes or cannot be removed never fails the sweep.
export async function sweepTempDir(
  dir: string,
  maxAgeMs: number,
  now: Date = new Date(),
): Promise<{ removed: number }> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return { removed: 0 };
  }
  let removed = 0;
  for (const name of names) {
    if (!name.startsWith(TEMP_FILE_PREFIX)) continue;
    const path = join(dir, name);
    const modifiedAt = await stat(path).then(
      (info) => (info.isFile() ? info.mtimeMs : null),
      () => null,
    );
    if (modifiedAt === null || now.getTime() - modifiedAt <= maxAgeMs) continue;
    const gone = await rm(path, { force: true }).then(
      () => true,
      () => false,
    );
    if (gone) removed += 1;
  }
  return { removed };
}
