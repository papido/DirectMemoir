import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { listBackgroundJobs, subscribeToBackgroundJobUpdates, type BackgroundJob } from "../services/backgroundJobs";
import { publishBackgroundJobResult } from "../services/backgroundJobResults";

export function useBackgroundJobs(roomId?: string, userId?: string) {
  const scope = `${userId || ""}:${roomId || ""}`;
  const [saved, setSaved] = useState<{ scope: string; jobs: BackgroundJob[] }>({ scope, jobs: [] });
  useEffect(() => {
    let cancelled = false;
    let refreshing = false;
    let requestVersion = 0;
    setSaved({ scope, jobs: [] });
    if (!roomId || !userId) return;
    const refresh = async (force = false) => {
      if (cancelled || (!force && refreshing) || AppState.currentState !== "active") return;
      const version = ++requestVersion;
      refreshing = true;
      try {
        const result = await listBackgroundJobs(roomId);
        if (!cancelled && version === requestVersion) result.forEach(publishBackgroundJobResult);
        if (!cancelled && version === requestVersion) setSaved((previous) =>
          previous.scope === scope && JSON.stringify(previous.jobs) === JSON.stringify(result) ? previous : { scope, jobs: result });
      } catch (error) {
        // Keep the last confirmed state during a temporary network interruption.
        // Starting work surfaces admission/configuration errors to the user.
      } finally {
        if (version === requestVersion) refreshing = false;
      }
    };
    void refresh();
    const interval = setInterval(() => void refresh(), 4000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh(true);
    });
    const unsubscribe = subscribeToBackgroundJobUpdates(() => void refresh(true));
    return () => { cancelled = true; clearInterval(interval); subscription.remove(); unsubscribe(); };
  }, [roomId, userId]);
  return saved.scope === scope ? saved.jobs : [];
}
