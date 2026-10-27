export const SOLO_SCENE_STYLES = [
  "Cinematic",
  "Natural",
  "Dreamy",
  "Animation",
] as const;
export type SoloSceneStyle = (typeof SOLO_SCENE_STYLES)[number];

export const SOLO_SCENE_LANGUAGES = [
  "Arabic",
  "Chinese",
  "English",
  "French",
  "German",
  "Italian",
  "Japanese",
  "Korean",
  "Portuguese",
  "Russian",
  "Spanish",
] as const;
export type SoloSceneLanguage = (typeof SOLO_SCENE_LANGUAGES)[number];

export interface SoloSceneDraft {
  title: string;
  prompt: string;
  style: SoloSceneStyle;
  dialogueLanguage: SoloSceneLanguage;
}

export interface SoloScene extends SoloSceneDraft {
  id: string;
  userId: string;
  createdAt: string;
  videoUrl: string | null;
  videoExpiresAt?: string | null;
  status: "draft" | "queued" | "generating" | "ready" | "failed" | "expired";
  error?: string;
}
