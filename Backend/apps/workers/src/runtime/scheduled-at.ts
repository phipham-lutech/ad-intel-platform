import type { Job } from "bullmq";

export type ScheduledTickJob = Partial<Pick<Job, "id" | "repeatJobKey">>;

const SLOT_DIGITS = /^\d+$/;

// The instant a job scheduler tick was due, or `fallbackMs` for a job added by hand. BullMQ's scheduler scripts
// (addJobScheduler, updateJobScheduler) name every iteration `repeat:<scheduler id>:<slot millis>` and dedupe the
// iterations on that id, for `every` and cron schedules alike. The other fields do not keep the slot: `delay` is zeroed
// when the delayed tick is promoted, `timestamp` is when the tick was created (when the one before it started), and
// `opts.prevMillis` is only set for cron schedules. scheduled-at.spec.ts checks this against a real scheduler.
export function scheduledAtOf(job: ScheduledTickJob | undefined, fallbackMs: number): number {
  const schedulerId = job?.repeatJobKey;
  const id = job?.id;
  if (schedulerId === undefined || id === undefined) {
    return fallbackMs;
  }
  const prefix = `repeat:${schedulerId}:`;
  const slot = id.startsWith(prefix) ? id.slice(prefix.length) : "";
  return SLOT_DIGITS.test(slot) ? Number(slot) : fallbackMs;
}

// Whether a tick of a queue that ticks every `everyMs` is the one that opens a window of `windowMs` (the first tick of
// an hour, of 4 hours). Judged by the slot the tick was scheduled for, so a tick that starts late still opens its
// window. A tick that runs into a later window opens that one only if it started after that window's own first slot:
// BullMQ then skips the slot (getJobSchedulerEveryNextMillis moves past slots already gone). A tick that started before
// it leaves it to that slot, which still runs, so the window is not opened twice. `ranMs` is read a little after BullMQ
// starts the tick, so near the edge this errs towards opening the window twice, never towards not opening it.
export function opensWindow(scheduledMs: number, ranMs: number, windowMs: number, everyMs: number): boolean {
  if (scheduledMs % windowMs < everyMs) return true;
  const windowStart = Math.floor(ranMs / windowMs) * windowMs;
  if (windowStart <= scheduledMs) return false;
  const windowFirstSlot = scheduledMs + Math.ceil((windowStart - scheduledMs) / everyMs) * everyMs;
  return ranMs > windowFirstSlot;
}
