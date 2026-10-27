import { supabase } from "./supabase";
import { uploadPrivateSceneReference } from "./r2Upload";
import type { SoloScene, SoloSceneDraft } from "../types/solo";

async function invokeSolo<T>(body: Record<string, unknown>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const { data, error } = await supabase.functions.invoke("solo-scenes", {
      body,
      signal: controller.signal,
    });
    if (error || data?.error) {
      const details = await error?.context?.json?.().catch(() => null);
      throw new Error(
        details?.error ||
          data?.error ||
          error?.message ||
          "Could not process your scene.",
      );
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function listSoloScenes() {
  const result = await invokeSolo<{ scenes: SoloScene[] }>({ action: "list" });
  if (!Array.isArray(result?.scenes))
    throw new Error("Could not read your saved scenes. Please refresh Solo.");
  return result;
}

export async function deleteSoloScene(sceneId: string) {
  const result = await invokeSolo<{ deleted: boolean }>({
    action: "delete",
    sceneId,
  });
  if (result?.deleted !== true)
    throw new Error("The server did not confirm scene deletion.");
}

export interface SoloSubmission {
  sceneId: string;
  picturePath?: string;
}

/** The same attempt survives ambiguous network failures without buying another render. */
export async function submitSoloScene(
  draft: SoloSceneDraft,
  pictureUri: string | null,
  attempt: SoloSubmission,
  onStage: (stage: string) => void,
  isCurrentAccount: () => boolean,
) {
  if (!isCurrentAccount()) throw new Error("Sign in again before generating.");
  onStage("Saving scene…");
  await invokeSolo({
    action: "create",
    sceneId: attempt.sceneId,
    title: draft.title,
    prompt: draft.prompt,
    style: draft.style,
    dialogueLanguage: draft.dialogueLanguage,
  });
  if (!isCurrentAccount())
    throw new Error("Your account changed. Reopen Solo to generate.");
  if (pictureUri && !attempt.picturePath) {
    onStage("Uploading picture…");
    const picture = await uploadPrivateSceneReference(
      supabase,
      attempt.sceneId,
      pictureUri,
    );
    attempt.picturePath = picture.referenceId;
  }
  if (!isCurrentAccount())
    throw new Error("Your account changed. Reopen Solo to generate.");
  onStage("Starting render…");
  const result = await invokeSolo<{ sceneId: string; jobId: string }>({
    action: "generate",
    sceneId: attempt.sceneId,
    picturePath: attempt.picturePath || null,
  });
  if (result?.sceneId !== attempt.sceneId || typeof result.jobId !== "string") {
    throw new Error(
      "The server did not confirm rendering. Open Solo to check this scene before retrying.",
    );
  }
  return result;
}
