import * as FileSystem from "expo-file-system/legacy";
import { Platform } from "react-native";

/** Keep photo, story and durable-job requests independent of the JS runtime on iOS. */
export function createBackgroundTransferFetch(supabaseUrl: string): typeof fetch {
  const functionsUrl = `${supabaseUrl.replace(/\/$/, "")}/functions/v1/`;
  let sequence = 0;
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const route = url.startsWith(functionsUrl) ? url.slice(functionsUrl.length) : "";
    if (Platform.OS !== "ios" || !FileSystem.cacheDirectory ||
        !["r2-upload-url", "background-jobs", "micro-scene-story"].includes(route) ||
        init?.method?.toUpperCase() !== "POST" || typeof init.body !== "string") {
      return fetch(input, init);
    }

    // Status reads run only while the UI is active. A background URLSession
    // can defer these tiny uploads and leave a completed render spinning.
    if (route === "background-jobs") {
      try {
        if (typeof JSON.parse(init.body)?.jobId === "string") return fetch(input, init);
      } catch {
        return fetch(input, init);
      }
    }

    const abortError = () => Object.assign(new Error("The request was cancelled"), { name: "AbortError" });
    if (init.signal?.aborted) throw abortError();
    const fileUri = `${FileSystem.cacheDirectory}background-transfer-${Date.now()}-${++sequence}.json`;
    let task: ReturnType<typeof FileSystem.createUploadTask> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      // URLSession background uploads require a file-backed body. Preserve the
      // exact moderated JSON and the SDK's auth headers; never replay a POST.
      await FileSystem.writeAsStringAsync(fileUri, init.body);
      if (init.signal?.aborted) throw abortError();
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((value, name) => { headers[name] = value; });
      task = FileSystem.createUploadTask(url, fileUri, {
        httpMethod: "POST",
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        sessionType: FileSystem.FileSystemSessionType.BACKGROUND,
        headers,
      });
      const cancelled = new Promise<never>((_resolve, reject) => {
        onAbort = () => {
          void task?.cancelAsync().catch(() => {});
          reject(abortError());
        };
        init.signal?.addEventListener("abort", onAbort, { once: true });
      });
      const result = await Promise.race([task.uploadAsync(), cancelled]);
      if (!result) throw abortError();
      return new Response(result.body, { status: result.status, headers: result.headers });
    } finally {
      if (onAbort) init.signal?.removeEventListener("abort", onAbort);
      await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
    }
  };
}
