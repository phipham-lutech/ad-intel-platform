import { randomUUID } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import { runFfmpeg, type FfmpegRunOptions } from "./ffmpeg-run";
import { TEMP_FILE_PREFIX } from "./temp";

export interface ProxyOptions {
  readonly dir: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly bin?: string;
  readonly spawn?: FfmpegRunOptions["spawn"];
}

export type ProxyResult =
  | { readonly kind: "ok"; readonly path: string; readonly bytes: number; cleanup(): Promise<void> }
  | { readonly kind: "failed"; readonly error: "timeout" | "unsupported_codec" | "source_unavailable" }
  | { readonly kind: "skipped"; readonly reason: "no_ffmpeg" };

// Same parameters as the Ads Management analysis proxy, so a video is read the same way on both sides: short side to
// 480 (never enlarged, forced even), H.264 yuv420p, mono AAC. The scale keeps its single quotes: they are ffmpeg filter
// quoting, and the call goes through no shell.
const SCALE_SHORT_SIDE_TO_480 =
  "scale='if(lt(iw,ih),trunc(min(480,iw)/2)*2,-2)':'if(lt(iw,ih),-2,trunc(min(480,ih)/2)*2)'";
export const MAX_ANALYZED_SECONDS = 183;
const NETWORK_TIMEOUT_US = 15_000_000;

// Reads from the first byte on the network or disk and writes only the light copy; the original never lands on disk.
export function proxyArgs(source: string, output: string): string[] {
  const remote = /^https?:\/\//u.test(source);
  return [
    ...["-hide_banner", "-loglevel", "error", "-nostdin", "-y"],
    ...(remote ? ["-rw_timeout", String(NETWORK_TIMEOUT_US)] : []),
    ...["-i", source],
    ...["-t", String(MAX_ANALYZED_SECONDS)],
    ...["-vf", SCALE_SHORT_SIDE_TO_480],
    ...["-sn", "-dn"],
    ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p"],
    ...["-c:a", "aac", "-b:a", "64k", "-ac", "1"],
    ...["-threads", "2"],
    ...["-movflags", "+faststart", output],
  ];
}

const SOURCE_PROBLEM = new RegExp(
  [
    "Server returned",
    "HTTP error",
    "Connection (?:refused|reset|timed out)",
    "timed out",
    "Name or service not known",
    "Failed to resolve",
    "Could not resolve",
    "No such file",
    "Input/output error",
    "Network is unreachable",
    "End of file",
    "Protocol not found",
  ].join("|"),
  "iu",
);

// Reason from the head of stderr. It is classified here and never returned: it can contain the input URL.
export function failureOfStderr(stderr: string): "source_unavailable" | "unsupported_codec" {
  return SOURCE_PROBLEM.test(stderr) ? "source_unavailable" : "unsupported_codec";
}

function acceptedSource(source: string): boolean {
  return /^https?:\/\//u.test(source) || source.startsWith("/");
}

async function removeQuietly(path: string): Promise<void> {
  await rm(path, { force: true }).catch(() => undefined);
}

export async function makeProxy(source: string, options: ProxyOptions): Promise<ProxyResult> {
  if (!acceptedSource(source)) return { kind: "failed", error: "source_unavailable" };
  try {
    await mkdir(options.dir, { recursive: true, mode: 0o700 });
  } catch {
    return { kind: "failed", error: "unsupported_codec" };
  }
  const path = join(options.dir, `${TEMP_FILE_PREFIX}${randomUUID()}.mp4`);
  const run = await runFfmpeg(proxyArgs(source, path), {
    timeoutMs: options.timeoutMs,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.bin === undefined ? {} : { bin: options.bin }),
    ...(options.spawn === undefined ? {} : { spawn: options.spawn }),
  });

  if (run.outcome === "no_binary") return { kind: "skipped", reason: "no_ffmpeg" };
  if (run.outcome !== "exited" || run.code !== 0) {
    await removeQuietly(path);
    if (run.outcome === "timeout" || run.outcome === "aborted") return { kind: "failed", error: "timeout" };
    return { kind: "failed", error: failureOfStderr(run.stderr.replaceAll(source, "<url>")) };
  }
  const bytes = await stat(path).then(
    (info) => info.size,
    () => 0,
  );
  if (bytes === 0) {
    await removeQuietly(path);
    return { kind: "failed", error: "unsupported_codec" };
  }
  return { kind: "ok", path, bytes, cleanup: () => removeQuietly(path) };
}
