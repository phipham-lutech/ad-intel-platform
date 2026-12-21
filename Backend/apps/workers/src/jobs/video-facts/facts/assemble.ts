import { videoFactsSchema, type VideoFacts } from "@adintel/shared";

import { SCENE_THRESHOLD, VIDEO_FACTS_VERSION } from "./constants";
import { VideoFactsShapeError, type ModelVideoFacts } from "./schema";

import type { ZodError } from "zod";

export type VideoFactsInput = VideoFacts["input"];
export type VideoEdit = VideoFacts["edit"];

// Editing pace from the cut times ffmpeg measured (ms). A time outside [1, duration] is dropped: the first frame is not
// a cut and a time past the end is noise of the counter. cuts_per_10s is rounded to two decimals (contract 3.8).
export function editFromCuts(cutsMs: readonly number[], durationMs: number): VideoEdit {
  const cuts = [...new Set(cutsMs.map((value) => Math.round(value)))]
    .filter((value) => value > 0 && value <= durationMs)
    .sort((a, b) => a - b);
  const perTenSeconds = durationMs > 0 ? Math.round((cuts.length / durationMs) * 10_000 * 100) / 100 : 0;
  return {
    cut_count: cuts.length,
    cuts_per_10s: perTenSeconds,
    first_cut_ms: cuts[0] ?? null,
    scene_threshold: SCENE_THRESHOLD,
  };
}

function shapeIssue(error: ZodError): string {
  const issue = error.issues[0];
  return issue === undefined ? "" : `${issue.path.join(".")}: ${issue.code}`;
}

// Joins what the model described with what we measured, then checks the strict contract schema.
export function assembleVideoFacts(parts: {
  readonly described: ModelVideoFacts;
  readonly input: VideoFactsInput;
  readonly cutsMs: readonly number[];
  readonly model: { readonly provider: string; readonly model: string };
  readonly analyzedAt: Date;
}): VideoFacts {
  const result = videoFactsSchema.safeParse({
    facts_version: VIDEO_FACTS_VERSION,
    analyzed_at: parts.analyzedAt.toISOString(),
    model: { provider: parts.model.provider, model: parts.model.model },
    input: parts.input,
    ...parts.described,
    edit: editFromCuts(parts.cutsMs, parts.input.duration_ms),
  });
  if (!result.success) throw new VideoFactsShapeError(`video facts break the schema (${shapeIssue(result.error)})`);
  return result.data;
}
