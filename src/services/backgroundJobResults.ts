import type { BackgroundJob } from "./backgroundJobs";

export interface BackgroundJobResult {
  data: any;
  error: (Error & { context: Response }) | null;
}

const listeners = new Map<string, Set<(result: BackgroundJobResult) => void>>();

export function subscribeToBackgroundJobResult(jobId: string, listener: (result: BackgroundJobResult) => void) {
  const subscribers = listeners.get(jobId) || new Set();
  subscribers.add(listener);
  listeners.set(jobId, subscribers);
  return () => {
    subscribers.delete(listener);
    if (!subscribers.size) listeners.delete(jobId);
  };
}

/** Deliver confirmed completion to a waiter whose original request may be suspended. */
export function publishBackgroundJobResult(job: BackgroundJob) {
  const subscribers = listeners.get(job.id);
  if (!subscribers || !["succeeded", "failed"].includes(job.status)) return;
  let outcome: BackgroundJobResult;
  if (job.status === "succeeded") {
    if (!job.result) return;
    outcome = { data: job.result, error: null };
  } else {
    const payload = { ...job.result, error: job.result?.error || job.message };
    outcome = { data: null, error: Object.assign(new Error(payload.error), {
      context: new Response(JSON.stringify(payload), {
        status: 409, headers: { "Content-Type": "application/json" },
      }),
    }) };
  }
  subscribers.forEach((listener) => listener(outcome));
}
