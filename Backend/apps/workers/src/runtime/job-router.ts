import { UnrecoverableError, type Job, type Processor } from "bullmq";

export type JobHandlers = Record<string, Processor>;

export function createJobRouter(handlers: JobHandlers): Processor {
  return (job: Job, token?: string, signal?: AbortSignal) => {
    const handler = handlers[job.name];
    if (!handler) {
      throw new UnrecoverableError(`no handler for job ${job.name} on queue ${job.queueName}`);
    }
    return handler(job, token, signal);
  };
}
