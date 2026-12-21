import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";

import type { ChildLike, SpawnFn } from "./ffmpeg-run";

export const HAS_FFMPEG = spawnSync("ffmpeg", ["-version"]).status === 0;

export function ffmpegSync(args: string[]): void {
  const run = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
  if (run.status !== 0) throw new Error(`ffmpeg fixture failed: ${run.stderr.toString().slice(0, 200)}`);
}

export interface FakeChildScript {
  readonly stderr?: string;
  readonly code?: number | null;
  readonly error?: NodeJS.ErrnoException;
  readonly hang?: boolean;
}

export interface FakeSpawn {
  readonly spawn: SpawnFn;
  readonly calls: { command: string; args: readonly string[] }[];
  readonly killed: () => boolean;
}

class FakeChild extends EventEmitter implements ChildLike {
  readonly stderr = new EventEmitter();

  constructor(private readonly onKill: () => void) {
    super();
  }

  kill(): boolean {
    this.onKill();
    setImmediate(() => this.emit("close", null));
    return true;
  }
}

// A child that answers with a script: it ends right away, fails to start, or hangs until it is killed.
export function fakeSpawn(script: FakeChildScript): FakeSpawn {
  const calls: { command: string; args: readonly string[] }[] = [];
  let killed = false;
  const spawn: SpawnFn = (command, args) => {
    calls.push({ command, args });
    const child = new FakeChild(() => {
      killed = true;
    });
    if (script.hang !== true) {
      setImmediate(() => {
        if (script.error !== undefined) {
          child.emit("error", script.error);
          return;
        }
        if (script.stderr !== undefined) child.stderr.emit("data", Buffer.from(script.stderr));
        child.emit("close", script.code ?? 0);
      });
    }
    return child;
  };
  return { spawn, calls, killed: () => killed };
}

export const ENOENT: NodeJS.ErrnoException = Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" });
