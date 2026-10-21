import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import NativeComposer, {
  type ExtractedPerson,
} from "../../modules/scene-reference-composer";
import { supabase } from "./supabase";
import { uploadPrivateSceneReference } from "./r2Upload";
import type { SceneReferenceComposition } from "../types";

export type SceneReferenceStage = "Downloading pictures…" | "Extracting person…" |
  "Choose a person" | "Combining pictures…" | "Uploading scene reference…";

const PICTURE_DOWNLOAD_TIMEOUT_MS = 15_000;

export class SceneReferenceError extends Error {
  constructor(public readonly code: "UNSUPPORTED" | "CANCELLED" | "NO_PERSON" | "DOWNLOAD_FAILED", message: string) {
    super(message);
    this.name = "SceneReferenceError";
  }
}

interface PreparedReference {
  localUri: string;
  imageUrl: string;
  width: number;
  height: number;
  composition: SceneReferenceComposition;
}

// Exact source URLs, scope, and pipeline version form the key. Never overwrite
// either source picture with a derivative, or reuse a derivative for new sources.
const cache = new Map<string, { scope: string; reference: PreparedReference }>();
const MAX_CACHED_REFERENCES = 8;

const removeFile = async (uri: string) => {
  try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch { /* Cache cleanup is best effort. */ }
};

export async function invalidateSceneReferenceCache(scope: string) {
  const files: string[] = [];
  for (const [key, entry] of cache) {
    if (entry.scope === scope) {
      cache.delete(key);
      files.push(entry.reference.localUri);
    }
  }
  await Promise.all(files.map(removeFile));
}

export async function sceneReferenceCapabilities() {
  if (Platform.OS !== "ios") {
    return { supported: false, reason: "Picture blending is available on supported iPhones and iPads." };
  }
  if (!NativeComposer) {
    return { supported: false, reason: "Install the updated DirectMemoir app to blend your picture into a scene." };
  }
  return NativeComposer.getCapabilities();
}

export async function prepareSceneReference(options: {
  roomId: string;
  scope: string;
  introImageUrl: string;
  personImageUrl: string;
  personReferenceId: string;
  signal: AbortSignal;
  selectPerson: (people: ExtractedPerson[]) => Promise<number | null>;
  onPersonSelected?: () => void;
  onStage: (stage: SceneReferenceStage) => void;
  onPreview: (uri: string) => void;
}): Promise<PreparedReference> {
  const { roomId, scope, introImageUrl, personImageUrl, signal } = options;
  const checkCancelled = () => {
    if (signal.aborted) throw new SceneReferenceError("CANCELLED", "Picture preparation cancelled.");
  };
  checkCancelled();
  const capabilities = await sceneReferenceCapabilities();
  checkCancelled();
  if (!capabilities.supported || !NativeComposer) {
    throw new SceneReferenceError("UNSUPPORTED", capabilities.reason || "Picture blending is unavailable on this device.");
  }
  const localSource = /^local_picture:[0-9a-f-]{36}$/i.test(options.personReferenceId);
  const pipelineVersion = localSource ? 2 : 1;
  const key = JSON.stringify([scope, introImageUrl, options.personReferenceId, pipelineVersion]);
  const cached = cache.get(key);
  if (cached && (await FileSystem.getInfoAsync(cached.reference.localUri)).exists) {
    checkCancelled();
    options.onPersonSelected?.();
    options.onPreview(cached.reference.localUri);
    return cached.reference;
  }
  cache.delete(key);

  const temporaryFiles: string[] = [];
  let outputUri: string | null = null;
  let retainOutput = false;
  try {
    if (!FileSystem.cacheDirectory) throw new Error("Picture preparation storage is unavailable.");
    const directory = `${FileSystem.cacheDirectory}scene-reference-inputs/`;
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const downloadDeadline = Date.now() + PICTURE_DOWNLOAD_TIMEOUT_MS;
    const downloadOnce = async (url: string, name: string, attempt: number, timeoutMs: number) => {
      if (!url.startsWith("https://")) throw new Error("A source picture is unavailable. Choose another picture.");
      if (timeoutMs <= 0) {
        throw new SceneReferenceError(
          "DOWNLOAD_FAILED",
          `${name === "person" ? "Your" : "Intro"} picture download timed out. Check your connection and try again.`,
        );
      }
      const uri = `${directory}${nonce}-${name}-${attempt}`;
      temporaryFiles.push(uri);
      const downloadTask = FileSystem.createDownloadResumable(url, uri);
      let cancelPromise: Promise<void> | null = null;
      const cancelDownload = () => {
        cancelPromise ??= downloadTask.cancelAsync().catch(() => {});
        return cancelPromise;
      };
      signal.addEventListener("abort", cancelDownload, { once: true });
      let downloadTimedOut = false;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const downloadPromise = downloadTask.downloadAsync();
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          downloadTimedOut = true;
          void cancelDownload();
          reject(new Error("Picture download timed out."));
        }, timeoutMs);
      });
      const deferCleanupUntilStopped = () => {
        void cancelDownload();
        const temporaryFileIndex = temporaryFiles.indexOf(uri);
        if (temporaryFileIndex >= 0) temporaryFiles.splice(temporaryFileIndex, 1);
        void downloadPromise.then(() => removeFile(uri), () => removeFile(uri));
      };
      let result: FileSystem.FileSystemDownloadResult | undefined;
      try {
        checkCancelled();
        result = await Promise.race([downloadPromise, timeoutPromise]);
      } catch (error) {
        if (downloadTimedOut) {
          // Do not wait indefinitely for native cancellation. Keep the temporary
          // file out of the outer cleanup until the native download has stopped.
          deferCleanupUntilStopped();
          throw new SceneReferenceError(
            "DOWNLOAD_FAILED",
            `${name === "person" ? "Your" : "Intro"} picture download timed out. Check your connection and try again.`,
          );
        }
        if (signal.aborted) {
          deferCleanupUntilStopped();
          throw new SceneReferenceError("CANCELLED", "Picture preparation cancelled.");
        }
        throw new SceneReferenceError(
          "DOWNLOAD_FAILED",
          error instanceof Error
            ? `Could not download ${name === "person" ? "your" : "the intro"} picture: ${error.message}. Check your connection and try again.`
            : `Could not download ${name === "person" ? "your" : "the intro"} picture. Check your connection and try again.`,
        );
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
        signal.removeEventListener("abort", cancelDownload);
      }
      checkCancelled();
      if (!result || result.status !== 200) {
        throw new SceneReferenceError(
          "DOWNLOAD_FAILED",
          `${name === "person" ? "Your" : "Intro"} picture download returned HTTP ${result?.status ?? "no response"}. Check your connection and try again.`,
        );
      }
      return result.uri;
    };
    const download = async (url: string, name: string) => {
      try {
        return await downloadOnce(url, name, 1, downloadDeadline - Date.now());
      } catch (firstError) {
        if (
          signal.aborted ||
          (firstError instanceof SceneReferenceError &&
            (firstError.code === "CANCELLED" ||
              firstError.message.includes("timed out") ||
              /HTTP 4\d\d/.test(firstError.message)))
        ) {
          throw firstError;
        }
        const remainingMs = downloadDeadline - Date.now();
        if (remainingMs <= 0) throw firstError;
        console.warn(
          `[scene-reference] ${name} picture download failed on first attempt; retrying once:`,
          firstError instanceof Error ? firstError.message : firstError,
        );
        await new Promise((resolve) => setTimeout(resolve, Math.min(500, remainingMs)));
        checkCancelled();
        return downloadOnce(url, name, 2, downloadDeadline - Date.now());
      }
    };
    options.onStage("Downloading pictures…");
    // Download sequentially so finally cannot clean up a still-running sibling.
    let personUri: string;
    if (localSource) {
      if (!personImageUrl.startsWith("file://") || !(await FileSystem.getInfoAsync(personImageUrl)).exists) {
        throw new Error("Your picture is no longer on this device. Choose it again.");
      }
      personUri = personImageUrl;
    } else {
      personUri = await download(personImageUrl, "person");
    }
    const backgroundUri = await download(introImageUrl, "background");
    options.onStage("Extracting person…");
    const people = await NativeComposer.extractPeople(personUri);
    temporaryFiles.push(...people.map((person) => person.uri));
    checkCancelled();
    if (!people.length) {
      throw new SceneReferenceError("NO_PERSON", "No person was found in Your Picture. Choose a clear picture of yourself and try again.");
    }
    let selectedId = people[0].id;
    if (people.length > 1) {
      options.onStage("Choose a person");
      const selection = await options.selectPerson(people);
      checkCancelled();
      if (selection === null) throw new SceneReferenceError("CANCELLED", "Picture preparation cancelled.");
      selectedId = selection;
    }
    const selected = people.find((person) => person.id === selectedId);
    if (!selected) throw new Error("The selected person is unavailable. Try again.");
    options.onPersonSelected?.();
    options.onStage("Combining pictures…");
    const combined = await NativeComposer.compose(selected.uri, backgroundUri);
    outputUri = combined.uri;
    checkCancelled();
    options.onPreview(combined.uri);
    options.onStage("Uploading scene reference…");
    const uploaded = await uploadPrivateSceneReference(supabase, roomId, combined.uri);
    const imageUrl = uploaded.imageUrl;
    checkCancelled();
    const reference: PreparedReference = {
      localUri: combined.uri,
      imageUrl,
      width: combined.width,
      height: combined.height,
      composition: {
        kind: "person_composite", intro_image_url: introImageUrl,
        person_image_url: options.personReferenceId, pipeline_version: pipelineVersion, instance_id: selectedId,
        reference_path: uploaded.referenceId,
      },
    };
    cache.set(key, { scope, reference });
    retainOutput = true;
    while (cache.size > MAX_CACHED_REFERENCES) {
      const oldestKey = cache.keys().next().value!;
      const oldest = cache.get(oldestKey)!;
      cache.delete(oldestKey);
      await removeFile(oldest.reference.localUri);
    }
    return reference;
  } finally {
    await Promise.all(temporaryFiles.map(removeFile));
    if (outputUri && !retainOutput) await removeFile(outputUri);
  }
}
