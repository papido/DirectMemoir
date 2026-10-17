import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { supabase } from "../services/supabase";
import type { MicroSceneStory, StoryRoom } from "../types";
import type { ChecklistTurn } from "../utils/sceneChecklist";

interface ChecklistSnapshot {
  room: Partial<StoryRoom> | null;
  story: Partial<MicroSceneStory> | null;
  turns: ChecklistTurn[];
}

export function useSceneChecklist(roomId: string, movieId: string, accountId?: string) {
  const scope = `${accountId}:${roomId}:${movieId}`;
  const localRoom = roomId.startsWith("room_");
  const [state, setState] = useState<{
    scope: string;
    snapshot: ChecklistSnapshot | null;
    loading: boolean;
  }>({ scope: "", snapshot: null, loading: true });

  useEffect(() => {
    if (!accountId || localRoom) return;
    let cancelled = false;
    let refreshing = false;
    let refreshAgain = false;
    setState({ scope, snapshot: null, loading: true });
    const refresh = async () => {
      if (cancelled || AppState.currentState === "background" || AppState.currentState === "inactive") return;
      if (refreshing) { refreshAgain = true; return; }
      refreshing = true;
      try {
        const [roomResult, storyResult, turnsResult] = await Promise.all([
          supabase.from("story_rooms")
            .select("id, scene_claims, active_claim_scene_index, active_claim_user_id, active_claim_username, active_claim_expires_at, block_video_urls, video_expired")
            .eq("id", roomId).maybeSingle(),
          supabase.from("micro_scene_stories").select("room_id, movie_id, scene_clips")
            .eq("room_id", roomId).eq("movie_id", movieId).maybeSingle(),
          movieId === roomId
            ? supabase.from("story_turns").select("turn_index, user_id, clip_video_url, shot_1_video_url")
              .eq("room_id", roomId)
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (roomResult.error) throw roomResult.error;
        if (storyResult.error) throw storyResult.error;
        if (turnsResult.error) throw turnsResult.error;
        if (!cancelled) setState({
          scope, loading: false,
          snapshot: {
            room: roomResult.data,
            story: roomResult.data ? storyResult.data as Partial<MicroSceneStory> | null : null,
            turns: roomResult.data ? (turnsResult.data || []) as ChecklistTurn[] : [],
          },
        });
      } catch (error) {
        if (!cancelled) {
          console.warn("Could not refresh scene checklist:", error);
          setState((previous) => ({ ...previous, loading: false }));
        }
      } finally {
        refreshing = false;
        if (refreshAgain && !cancelled) {
          refreshAgain = false;
          void refresh();
        }
      }
    };
    const channel = supabase.channel(`scene-checklist:${scope}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "micro_scene_stories", filter: `room_id=eq.${roomId}` }, () => void refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "story_rooms", filter: `id=eq.${roomId}` }, () => void refresh());
    if (movieId === roomId) {
      channel.on("postgres_changes", { event: "*", schema: "public", table: "story_turns", filter: `room_id=eq.${roomId}` }, () => void refresh());
    }
    channel.subscribe((status) => { if (status === "SUBSCRIBED") void refresh(); });
    void refresh();
    // Poll as well because older projects may not publish movie-story changes.
    const timer = setInterval(() => void refresh(), 8000);
    const appState = AppState.addEventListener("change", (status) => {
      if (status === "active") void refresh();
    });
    return () => {
      cancelled = true;
      clearInterval(timer);
      appState.remove();
      void supabase.removeChannel(channel);
    };
  }, [scope, accountId, roomId, movieId, localRoom]);

  return state.scope === scope && accountId && !localRoom
    ? { snapshot: state.snapshot, loading: state.loading }
    : { snapshot: null, loading: Boolean(accountId) && !localRoom };
}
