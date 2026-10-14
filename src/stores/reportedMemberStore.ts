import { create } from "zustand";
import { supabase } from "../services/supabase";

interface ReportedMemberState {
  roomId: string | null;
  memberIds: string[];
  loading: boolean;
  loaded: boolean;
  refresh: (roomId: string | null) => Promise<void>;
}

let refreshSequence = 0;

export const useReportedMemberStore = create<ReportedMemberState>((set) => ({
  roomId: null,
  memberIds: [],
  loading: false,
  loaded: false,
  refresh: async (roomId) => {
    const sequence = ++refreshSequence;
    if (!roomId) {
      set({ roomId: null, memberIds: [], loading: false, loaded: false });
      return;
    }

    set((state) => ({
      roomId,
      memberIds: state.roomId === roomId ? state.memberIds : [],
      loaded: state.roomId === roomId ? state.loaded : false,
      loading: true,
    }));

    try {
      const { data, error } = await supabase.rpc("get_hidden_crew_members", {
        p_room_id: roomId,
      });
      if (error) throw error;
      if (sequence === refreshSequence) {
        set({ roomId, memberIds: (data ?? []) as string[], loading: false, loaded: true });
      }
    } catch (error) {
      console.warn("Could not load crew-hidden members:", error);
      if (sequence === refreshSequence) set({ roomId, loading: false });
    }
  },
}));
