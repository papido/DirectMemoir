import { create } from "zustand";
import { supabase } from "../services/supabase";
import { useAuthStore } from "./authStore";

export const usePersonalBlockStore = create<{
  ownerId: string | null;
  blockedIds: string[];
  refresh: () => Promise<void>;
}>((set) => ({
  ownerId: null,
  blockedIds: [],
  refresh: async () => {
    const ownerId = useAuthStore.getState().user?.id ?? null;
    set((state) => state.ownerId === ownerId ? state : { ownerId, blockedIds: [] });
    if (!ownerId) return;
    const { data, error } = await supabase.rpc("get_my_blocked_users");
    if (useAuthStore.getState().user?.id !== ownerId) return;
    if (error) {
      console.warn("Could not refresh personal blocks", error);
      return;
    }
    set({ ownerId, blockedIds: (data ?? []).map((block: { user_id: string }) => block.user_id) });
  },
}));
