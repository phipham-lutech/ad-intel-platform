import { DEFAULT_FFMPEG_BIN, runFfmpeg, type FfmpegRunOptions } from "./ffmpeg-run";

export const SCENE_THRESHOLD = 0.3;
const PROBE_TIMEOUT_MS = 15_000;
const SCENE_TIMEOUT_MS = 120_000;
const SCENE_STDERR_CHARS = 8_000_000;

export interface MediaProbe {
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly hasAudio: boolean;
}

export interface MeasureOptions {
  readonly bin?: string;
  readonly timeoutMs?: number;
  readonly spawn?: FfmpegRunOptions["spawn"];
}

export class MediaProbeError extends Error {
  constructor(
    readonly failure: "NO_FFMPEG" | "TIMEOUT" | "UNREADABLE",
    message: string,
  ) {
    super(message);
    this.name = "MediaProbeError";
  }
}

const DURATION = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/u;
const VIDEO_STREAM = /^\s*Stream #\d+:\d+[^:\n]*: Video: (.*)$/gmu;
const AUDIO_STREAM = /^\s*Stream #\d+:\d+[^:\n]*: Audio: /mu;
const SIZE = /,\s(\d{2,5})x(\d{2,5})[\s,[]/u;
const FPS = /(\d+(?:\.\d+)?) fps/u;
const TBR = /(\d+(?:\.\d+)?) tbr/u;

// The `-i` banner of ffmpeg (the machine has ffmpeg only, no ffprobe): duration, the first real video stream (not a
// cover picture) with its size and frame rate, and whether any audio stream exists.
export function parseProbe(banner: string): MediaProbe | null {
  const duration = DURATION.exec(banner);
  if (duration === null) return null;
  const seconds = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;

  for (const match of banner.matchAll(VIDEO_STREAM)) {
    const line = match[1] ?? "";
    if (line.includes("(attached pic)")) continue;
    const size = SIZE.exec(line);
    const rate = FPS.exec(line) ?? TBR.exec(line);
    if (size === null || rate === null) continue;
    const fps = Number(rate[1]);
    if (!Number.isFinite(fps) || fps <= 0) continue;
    return {
      durationMs: Math.round(seconds * 1000),
      width: Number(size[1]),
      height: Number(size[2]),
      fps,
      hasAudio: AUDIO_STREAM.test(banner),
    };
  }
  return null;
}

function runOptionsOf(options: MeasureOptions, timeoutMs: number, maxStderrChars: number): FfmpegRunOptions {
  return {
    bin: options.bin ?? DEFAULT_FFMPEG_BIN,
    timeoutMs: options.timeoutMs ?? timeoutMs,
    maxStderrChars,
    ...(options.spawn === undefined ? {} : { spawn: options.spawn }),
  };
}

function errorOfRun(outcome: "timeout" | "aborted" | "no_binary" | "spawn_error"): MediaProbeError {
  if (outcome === "no_binary") return new MediaProbeError("NO_FFMPEG", "ffmpeg is not installed");
  if (outcome === "spawn_error") return new MediaProbeError("UNREADABLE", "ffmpeg could not be started");
  return new MediaProbeError("TIMEOUT", "ffmpeg ran over its limit");
}

// `ffmpeg -i file` with no output prints the banner and exits 1 without decoding, so the exit code is not a signal.
export async function probeMedia(path: string, options: MeasureOptions = {}): Promise<MediaProbe> {
  const run = await runFfmpeg(
    ["-hide_banner", "-nostdin", "-i", path],
    runOptionsOf(options, PROBE_TIMEOUT_MS, 64_000),
  );
  if (run.outcome !== "exited") throw errorOfRun(run.outcome);
  const probe = parseProbe(run.stderr);
  if (probe === null) throw new MediaProbeError("UNREADABLE", "ffmpeg found no video stream or duration");
  return probe;
}

export function sceneDetectArgs(path: string, threshold: number = SCENE_THRESHOLD): string[] {
  return [
    ...["-hide_banner", "-nostdin", "-nostats", "-loglevel", "info"],
    ...["-i", path],
    ...["-map", "0:v:0", "-an", "-sn", "-dn"],
    ...["-vf", `select='gt(scene,${String(threshold)})',showinfo`],
    ...["-f", "null", "-"],
  ];
}

const PTS_TIME = /\[Parsed_showinfo[^\]]*\][^\n]*?\bpts_time:\s*(-?[0-9]+(?:\.[0-9]+)?)/gu;

export function parseSceneCuts(stderr: string): number[] {
  const cuts: number[] = [];
  for (const match of stderr.matchAll(PTS_TIME)) {
    const seconds = Number(match[1]);
    if (Number.isFinite(seconds) && seconds >= 0) cuts.push(Math.round(seconds * 1000));
  }
  return cuts;
}

// Millisecond marks of the frames that pass the scene threshold, one per cut, as Ads Management counts them.
export async function sceneCuts(
  path: string,
  threshold: number = SCENE_THRESHOLD,
  options: MeasureOptions = {},
): Promise<number[]> {
  const run = await runFfmpeg(
    sceneDetectArgs(path, threshold),
    runOptionsOf(options, SCENE_TIMEOUT_MS, SCENE_STDERR_CHARS),
  );
  if (run.outcome !== "exited") throw errorOfRun(run.outcome);
  if (run.code !== 0) throw new MediaProbeError("UNREADABLE", "ffmpeg could not read the video");
  return parseSceneCuts(run.stderr);
}
