import { Platform } from "react-native";
import * as WebBrowser from "expo-web-browser";

const CALLBACK_URL = "directmemoir://turnstile";
const DEFAULT_PAGE_URL = "https://recipeflow.top/turnstile/";

/** Fetch a fresh, single-use Turnstile token before each Supabase Auth request. */
export async function getTurnstileToken(): Promise<string | null> {
  if (Platform.OS === "web") {
    throw new Error("Turnstile verification requires the iOS or Android app.");
  }

  const pageUrl = process.env.EXPO_PUBLIC_TURNSTILE_PAGE_URL?.trim() || DEFAULT_PAGE_URL;

  let challengeUrl: URL;
  try {
    challengeUrl = new URL(pageUrl);
  } catch {
    throw new Error("Turnstile page URL is invalid.");
  }
  if (challengeUrl.protocol !== "https:") {
    throw new Error("Turnstile page must use HTTPS.");
  }

  try {
    const page = await fetch(challengeUrl.toString());
    if (!page.ok || !(await page.text()).includes('name="directmemoir-turnstile"')) {
      throw new Error("Turnstile page is not published yet.");
    }
  } catch (error) {
    if (error instanceof Error && error.message === "Turnstile page is not published yet.") throw error;
    throw new Error("Turnstile page could not be reached. Please try again.");
  }

  const state = `verify_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  challengeUrl.searchParams.set("state", state);

  const result = await WebBrowser.openAuthSessionAsync(
    challengeUrl.toString(),
    CALLBACK_URL,
  );
  if (result.type !== "success") return null;

  const callback = new URL(result.url);
  if (callback.protocol !== "directmemoir:" || callback.hostname !== "turnstile" ||
      callback.searchParams.get("state") !== state) {
    throw new Error("Turnstile verification did not return to this request.");
  }
  const token = callback.searchParams.get("token");
  if (!token) throw new Error("Turnstile did not return a verification token.");
  return token;
}
