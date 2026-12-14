import type { JobSink, PullJobSpec } from "../pull-jobs";

export class MemoryJobSink implements JobSink {
  readonly jobs: PullJobSpec[] = [];

  enqueue(jobs: readonly PullJobSpec[]): Promise<void> {
    this.jobs.push(...jobs);
    return Promise.resolve();
  }

  clear(): void {
    this.jobs.length = 0;
  }
}
