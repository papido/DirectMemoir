import { useCallback, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { supabase } from "../services/supabase";

// An authoritative empty RLS response clears already-open, cached room screens.
export function useCrewAvailability(roomId: string): boolean {
  const [unavailableRoomId, setUnavailableRoomId] = useState<string | null>(null);
  useFocusEffect(useCallback(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const { data, error } = await supabase.from("story_rooms").select("id").eq("id", roomId).maybeSingle();
        if (!cancelled && !error) setUnavailableRoomId(data ? null : roomId);
      } catch { /* A connection failure does not prove that access was revoked. */ }
    };
    void check();
    const timer = setInterval(() => { void check(); }, 30000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [roomId]));
  return unavailableRoomId !== roomId;
}
