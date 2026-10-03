import * as FileSystem from "expo-file-system/legacy";
import type { SupabaseClient } from "@supabase/supabase-js";

type MediaKind = "reference" | "frame" | "voice" | "avatar";

function decodeBase64(input: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const data = input.replace(/=+$/, "");
  const bytes = new Uint8Array(Math.floor(data.length * 3 / 4));
  let offset = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = alphabet.indexOf(data[i]);
    const b = alphabet.indexOf(data[i + 1]);
    const c = alphabet.indexOf(data[i + 2]);
    const d = alphabet.indexOf(data[i + 3]);
    bytes[offset++] = (a << 2) | (b >> 4);
    if (c >= 0) bytes[offset++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0) bytes[offset++] = ((c & 3) << 6) | d;
  }
  return bytes.subarray(0, offset);
}

export async function uploadLocalMediaToR2(
  client: SupabaseClient,
  roomId: string,
  uri: string,
  kind: MediaKind,
): Promise<string> {
  if (/^https?:\/\//.test(uri)) return uri;
  const { data, error } = await client.functions.invoke("r2-upload-url", {
    body: { roomId, kind },
  });
  if (error || !data?.uploadUrl || !data?.publicUrl || !data?.contentType) {
    throw error || new Error("Could not prepare R2 upload");
  }

  if (/^(file|ph|content):\/\//.test(uri)) {
    try {
      const result = await FileSystem.uploadAsync(data.uploadUrl, uri, {
        httpMethod: "PUT",
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        headers: { "Content-Type": data.contentType },
      });
      if (result.status >= 200 && result.status < 300) return data.publicUrl;
      throw new Error(`R2 upload failed (${result.status})`);
    } catch (nativeError) {
      console.warn("Native R2 upload failed; retrying as binary:", nativeError);
    }
  }

  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  const response = await fetch(data.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": data.contentType },
    body: decodeBase64(base64) as any,
  });
  if (!response.ok) throw new Error(`R2 upload failed (${response.status})`);
  return data.publicUrl;
}
