import { create } from "zustand";
import { deleteSoloScene, listSoloScenes } from "../services/soloScenes";
import { useAuthStore } from "./authStore";
import type { SoloScene, SoloSceneDraft } from "../types/solo";

interface SoloState {
  ownerId: string | null;
  scenes: SoloScene[];
  hasLoaded: boolean;
  isLoading: boolean;
  error: string | null;
  refresh: (userId: string, silent?: boolean) => Promise<void>;
  deleteScene: (userId: string, sceneId: string) => Promise<void>;
  markSubmitted: (userId: string, id: string, draft: SoloSceneDraft) => void;
}

let version = 0;
export const useSoloStore = create<SoloState>((set, get) => ({
  ownerId: null,
  scenes: [],
  hasLoaded: false,
  isLoading: false,
  error: null,
  refresh: async (userId, silent = false) => {
    const current = ++version;
    const isCurrent = () =>
      current === version && useAuthStore.getState().user?.id === userId;
    if (!isCurrent()) return;
    const ownerChanged = get().ownerId !== userId;
    if (ownerChanged || !silent)
      set({
        ownerId: userId,
        ...(ownerChanged ? { scenes: [], error: null, hasLoaded: false } : {}),
        ...(!silent ? { isLoading: true } : {}),
      });
    try {
      const result = await listSoloScenes();
      if (isCurrent()) {
        const previous = get().scenes;
        const creditStatusChanged = result.scenes.some(
          (scene) =>
            ["generating", "ready", "failed"].includes(scene.status) &&
            previous.find((item) => item.id === scene.id)?.status !==
              scene.status,
        );
        set({ scenes: result.scenes, error: null, hasLoaded: true });
        if (creditStatusChanged)
          void useAuthStore
            .getState()
            .refreshProfile()
            .catch(() => {});
      }
    } catch (error) {
      if (isCurrent())
        set({
          hasLoaded: true,
          error:
            error instanceof Error
              ? error.message
              : "Could not load your scenes.",
        });
    } finally {
      if (isCurrent() && !silent) set({ isLoading: false });
    }
  },
  deleteScene: async (userId, sceneId) => {
    if (useAuthStore.getState().user?.id !== userId)
      throw new Error("Sign in again before deleting this scene.");
    ++version;
    set({ isLoading: false });
    await deleteSoloScene(sceneId);
    if (useAuthStore.getState().user?.id !== userId)
      throw new Error("Your account changed before deletion completed.");
    ++version;
    set((state) => ({
      scenes:
        state.ownerId === userId
          ? state.scenes.filter((scene) => scene.id !== sceneId)
          : state.scenes,
      error: null,
    }));
  },
  markSubmitted: (userId, id, draft) => {
    if (useAuthStore.getState().user?.id !== userId) return;
    ++version;
    set((state) => ({
      ownerId: userId,
      hasLoaded: true,
      isLoading: false,
      error: null,
      scenes: [
        {
          ...draft,
          id,
          userId,
          createdAt: new Date().toISOString(),
          videoUrl: null,
          status: "queued",
        },
        ...(state.ownerId === userId
          ? state.scenes.filter((scene) => scene.id !== id)
          : []),
      ],
    }));
  },
}));
