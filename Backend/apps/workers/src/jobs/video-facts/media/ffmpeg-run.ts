import { spawn } from "node:child_process";

export interface ChildLike {
  readonly stderr: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown } | null;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: "close", listener: (code: number | null) => void): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
}

export type SpawnFn = (command: string, args: readonly string[]) => ChildLike;

export interface FfmpegRunOptions {
  readonly bin?: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly spawn?: SpawnFn;
  readonly maxStderrChars?: number;
}

export type FfmpegOutcome = "exited" | "timeout" | "aborted" | "no_binary" | "spawn_error";

export interface FfmpegRun {
  readonly code: number | null;
  readonly stderr: string;
  readonly outcome: FfmpegOutcome;
}

export const DEFAULT_FFMPEG_BIN = "ffmpeg";
const DEFAULT_STDERR_CHARS = 4_096;
const MISSING_BINARY_CODES: ReadonlySet<string> = new Set(["ENOENT", "EACCES"]);

const defaultSpawn: SpawnFn = (command, args) => spawn(command, [...args], { stdio: ["ignore", "ignore", "pipe"] });

function outcomeOfSpawnError(error: unknown): FfmpegOutcome {
  const code: unknown = typeof error === "object" && error !== null ? Reflect.get(error, "code") : undefined;
  return typeof code === "string" && MISSING_BINARY_CODES.has(code) ? "no_binary" : "spawn_error";
}

// Runs ffmpeg once with a hard timeout (SIGKILL) and an abort signal. Never throws: every way it can end is an outcome.
// stderr is kept only up to a cap; callers that print it must treat it as untrusted (it may contain the input URL).
export function runFfmpeg(args: readonly string[], options: FfmpegRunOptions): Promise<FfmpegRun> {
  const { bin = DEFAULT_FFMPEG_BIN, timeoutMs, signal, maxStderrChars = DEFAULT_STDERR_CHARS } = options;
  if (signal?.aborted === true) return Promise.resolve({ code: null, stderr: "", outcome: "aborted" });
  const start = options.spawn ?? defaultSpawn;

  return new Promise((resolve) => {
    let child: ChildLike;
    try {
      child = start(bin, args);
    } catch (error) {
      resolve({ code: null, stderr: "", outcome: outcomeOfSpawnError(error) });
      return;
    }

    let stderr = "";
    let stopped: "timeout" | "aborted" | null = null;
    let settled = false;
    const stop = (why: "timeout" | "aborted"): void => {
      if (stopped !== null) return;
      stopped = why;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => {
      stop("timeout");
    }, timeoutMs);
    const onAbort = (): void => {
      stop("aborted");
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const finish = (result: FfmpegRun): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };

    child.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderr.length >= maxStderrChars) return;
      stderr += chunk.toString().slice(0, maxStderrChars - stderr.length);
    });
    child.once("error", (error) => {
      finish({ code: null, stderr: "", outcome: outcomeOfSpawnError(error) });
    });
    child.once("close", (code) => {
      finish({ code, stderr, outcome: stopped ?? "exited" });
    });
  });
}
