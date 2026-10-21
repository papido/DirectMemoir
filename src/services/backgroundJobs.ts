import { AppState, Platform } from "react-native";
import { supabase } from "./supabase";

export type BackgroundJobKind = "story" | "intro" | "outro" | "scene" | "stitch";
export interface BackgroundJob {
  id: string;
  room_id: string;
  movie_id: string;
  kind: BackgroundJobKind;
  scene_index: number;
  status: "queued" | "running" | "succeeded" | "failed";
  message: string;
  result?: any;
  created_at: string;
  updated_at: string;
}

export const backgroundJobRequestId = () => "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g,
  (character) => { const random = Math.floor(Math.random() * 16); return (character === "x" ? random : (random & 3) | 8).toString(16); });

const jobListeners = new Set<() => void>();
export function subscribeToBackgroundJobUpdates(listener: () => void) {
  jobListeners.add(listener);
  return () => { jobListeners.delete(listener); };
}

export async function enqueueBackgroundJob(kind: BackgroundJobKind, payload: Record<string, unknown>, retryJobId?: string) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Sign in before starting generation");
  // Give newly dispatched work a fresh session rather than one about to expire.
  if (session.expires_at && session.expires_at * 1000 < Date.now() + 5 * 60 * 1000) {
    const { error } = await supabase.auth.refreshSession();
    if (error) throw error;
  }
  const requestId = backgroundJobRequestId();
  const { data, error } = await supabase.functions.invoke("background-jobs", {
    body: { requestId, kind, payload, ...(retryJobId ? { retryJobId } : {}) },
  });
  if (error) {
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error || error.message || "Could not start background processing");
  }
  if (!data?.jobId) throw new Error("The server did not confirm the background job");
  jobListeners.forEach((listener) => listener());
  return data.jobId as string;
}

export async function listBackgroundJobs(roomId: string): Promise<BackgroundJob[]> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("Job status check timed out"));
      }, 15_000);
    });
    const { data, error } = await Promise.race([
      Promise.resolve(supabase.from("background_jobs")
        .select("id,room_id,movie_id,kind,scene_index,status,message,result,created_at,updated_at")
        .eq("room_id", roomId).order("created_at", { ascending: false }).limit(30)
        .abortSignal(controller.signal)),
      timeout,
    ]);
    if (error) throw error;
    return data || [];
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function waitForBackgroundJob(jobId: string): Promise<any> {
  // This waits only for UI consumers. Modal continues even if this process is
  // suspended or terminated; reopening the app reads the persisted job/result.
  let recoveryDeadline = Date.now() + 60 * 60 * 1000;
  while (Date.now() < recoveryDeadline) {
    if (Platform.OS !== "web" && AppState.currentState !== "active") {
      await new Promise<void>((resolve) => {
        const subscription = AppState.addEventListener("change", (state) => {
          if (state === "active") { recoveryDeadline = Date.now() + 60 * 60 * 1000; subscription.remove(); resolve(); }
        });
        if (AppState.currentState === "active") { subscription.remove(); resolve(); }
      });
    }
    // A suspended native network request may never settle. On foreground
    // return, query again instead of leaving a picture button spinning forever.
    let wasBackgrounded = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let subscription: ReturnType<typeof AppState.addEventListener> | undefined;
    const wakeup = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), 15_000);
      subscription = AppState.addEventListener("change", (state) => {
        if (state !== "active") wasBackgrounded = true;
        else if (wasBackgrounded) { recoveryDeadline = Date.now() + 60 * 60 * 1000; resolve(null); }
      });
    });
    const outcome = await Promise.race([
      Promise.resolve(supabase.from("background_jobs").select("status,message,result").eq("id", jobId).maybeSingle())
        .catch(() => null), wakeup,
    ]);
    if (timer) clearTimeout(timer);
    subscription?.remove();
    if (!outcome) continue;
    const { data, error } = outcome;
    if (!error && !data) throw new Error("This job is no longer available");
    if (data?.status === "succeeded") return data.result;
    if (data?.status === "failed") throw new Error(data.message);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw new Error("This job is still processing. Reopen the movie to check its status.");
}
