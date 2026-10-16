// Zustand Auth Store: Supabase Session, Profiles, Device-Bound Credits & Multi-Provider Auth
import { create } from "zustand";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as WebBrowser from "expo-web-browser";
import { GENERATION_PENDING_PREFIX, supabase } from "../services/supabase";
import { identifyUser } from "../services/revenuecat";
import { UserProfile } from "../types";

WebBrowser.maybeCompleteAuthSession();

interface AuthState {
  user: UserProfile | null;
  session: any | null;
  isLoading: boolean;
  error: string | null;
  deviceId: string | null;

  initialize: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<boolean>;
  signUpWithEmail: (
    email: string,
    password: string,
    username: string,
  ) => Promise<boolean>;
  signInWithGoogle: () => Promise<boolean>;
  signInWithApple: () => Promise<boolean>;
  handleOAuthCallback: (url: string) => Promise<boolean>;
  updateProfile: (updates: {
    username?: string;
    avatar_url?: string;
  }) => Promise<boolean>;
  updateCreditsLocally: (delta: number, options?: { syncToServer?: boolean }) => void;
  deductCreditOnServer: (userId: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
  syncDeviceCreditsWithServer: (userId: string) => Promise<number>;
  signOut: () => Promise<void>;
  changePassword: (
    newPassword: string,
  ) => Promise<{ success: boolean; error?: string }>;
  deleteAccount: () => Promise<boolean>;
}

const GUEST_STORAGE_KEY = "@cinerelay_guest_profile";
const DEVICE_ID_KEY = "@cinerelay_device_id";
const DEVICE_CREDITS_KEY = "@cinerelay_device_credits_ledger";
const DEVICE_CLAIMED_KEY = "@cinerelay_device_welcome_claimed";

async function clearDeletedAccountLocalData(userId: string): Promise<void> {
  const allKeys = await AsyncStorage.getAllKeys();
  const accountRoomsKey = `@cinerelay_user_rooms_${userId}`;
  const roomIds = new Set<string>();
  const cachedRooms = await AsyncStorage.getItem(accountRoomsKey);
  if (cachedRooms) {
    try {
      const parsed = JSON.parse(cachedRooms);
      if (Array.isArray(parsed)) {
        for (const room of parsed) if (typeof room?.id === "string") roomIds.add(room.id);
      }
    } catch {
      // The cache is disposable; continue cleaning the keys that identify this account.
    }
  }

  const remove = new Set<string>([
    accountRoomsKey,
    `@directmemoir_legal_agreement:${userId}`,
    ...allKeys.filter((key) =>
      key.startsWith(`@cinerelay_movie_chars_${userId}_`) ||
      key.startsWith(`@cinerelay_scene_char_${userId}_`)),
  ]);
  for (const roomId of roomIds) remove.add(`@cinerelay_short_movies_${roomId}`);

  const pendingKeys = allKeys.filter((key) => key.startsWith(GENERATION_PENDING_PREFIX));
  if (pendingKeys.length) {
    const pendingEntries = await AsyncStorage.multiGet(pendingKeys);
    for (const [key, raw] of pendingEntries) {
      if (!raw) continue;
      try {
        if (JSON.parse(raw)?.userId === userId) remove.add(key);
      } catch {
        // Leave malformed pending records to the existing recovery cleanup.
      }
    }
  }
  if (remove.size) await AsyncStorage.multiRemove(Array.from(remove));
}

/**
 * Generate standard UUID v4 string compatible with Postgres UUID columns
 */
export function generateUUID(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Retrieve or generate persistent device identifier
 */
export async function getOrCreateDeviceId(): Promise<string> {
  let deviceId = await AsyncStorage.getItem(DEVICE_ID_KEY);
  if (!deviceId) {
    deviceId =
      "dev_" + Math.random().toString(36).substring(2, 12) + "_" + Date.now();
    await AsyncStorage.setItem(DEVICE_ID_KEY, deviceId);
  }
  return deviceId;
}

/**
 * Get the locally cached credit balance. New installs start at zero; the
 * server remains authoritative for account balances.
 */
export async function getDeviceRemainingCredits(): Promise<number> {
  const claimed = await AsyncStorage.getItem(DEVICE_CLAIMED_KEY);
  if (!claimed) {
    // Mark the local ledger initialized without creating credits.
    await AsyncStorage.setItem(DEVICE_CLAIMED_KEY, "true");
    await AsyncStorage.setItem(DEVICE_CREDITS_KEY, "0");
    return 0;
  }
  const stored = await AsyncStorage.getItem(DEVICE_CREDITS_KEY);
  return stored !== null ? Math.max(0, parseInt(stored, 10)) : 0;
}

/**
 * Update device credits ledger on disk
 */
export async function setDeviceRemainingCredits(
  credits: number,
): Promise<void> {
  await AsyncStorage.setItem(DEVICE_CLAIMED_KEY, "true");
  await AsyncStorage.setItem(
    DEVICE_CREDITS_KEY,
    Math.max(0, credits).toString(),
  );
}

// Serialize mutations so a refund cannot overtake its deduction. Keep the chain
// resolved after failures so later operations and profile refreshes can proceed.
let pendingCreditSync: Promise<void> = Promise.resolve();
function queueCreditSync(operation: () => Promise<void>): Promise<void> {
  pendingCreditSync = pendingCreditSync.then(operation).catch((error) => {
    console.warn("[authStore] Server credit sync failed:", error);
  });
  return pendingCreditSync;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  session: null,
  isLoading: true,
  error: null,
  deviceId: null,

  initialize: async () => {
    try {
      set({ isLoading: true, error: null });

      const deviceId = await getOrCreateDeviceId();
      set({ deviceId });

      // Check Supabase session safely
      let session: any = null;
      try {
        const res = await supabase.auth.getSession();
        session = res.data?.session ?? null;
      } catch (e) {
        console.warn(
          "Could not fetch Supabase session, continuing without an authenticated session:",
          e,
        );
      }

      if (session?.user) {
        set({ session });
        await get().syncDeviceCreditsWithServer(session.user.id);
        await supabase.rpc("claim_verified_account_trial");
        await get().refreshProfile();
      } else {
        set({ user: null, session: null });
      }

      // Listen to auth state changes
      supabase.auth.onAuthStateChange((_event, newSession) => {
        set({ session: newSession });
        if (newSession?.user) {
          setTimeout(() => {
            void get().syncDeviceCreditsWithServer(newSession.user.id)
              .then(async () => {
                const { error } = await supabase.rpc("claim_verified_account_trial");
                if (error) {
                  console.warn("[authStore] Verified trial credit claim failed:", error);
                }
              })
              .then(() => get().refreshProfile());
          }, 0);
        } else if (!get().user) {
          set({ session: null });
        }
      });
    } catch (err: any) {
      console.warn("Auth init warning:", err);
    } finally {
      set({ isLoading: false });
    }
  },

  syncDeviceCreditsWithServer: async (userId: string): Promise<number> => {
    try {
      await pendingCreditSync;
      const deviceId = await getOrCreateDeviceId();
      const localDeviceCredits = await getDeviceRemainingCredits();

      const { data: serverCredits, error } = await supabase.rpc(
        "claim_or_sync_device_credits",
        {
          p_device_id: deviceId,
          p_user_id: userId,
          p_local_credits: localDeviceCredits,
        },
      );

      if (!error && typeof serverCredits === "number") {
        await setDeviceRemainingCredits(serverCredits);
        return serverCredits;
      }
      return localDeviceCredits;
    } catch (err) {
      console.warn("syncDeviceCreditsWithServer error:", err);
      return await getDeviceRemainingCredits();
    }
  },

  refreshProfile: async () => {
    const { session, user: currentUser } = get();
    const userId = session?.user?.id || currentUser?.id;
    if (!userId || !session?.user) return;

    try {
      await pendingCreditSync;
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .single();

      if (data && !error) {
        const profile: UserProfile = {
          id: data.id,
          username: data.username,
          avatar_url: data.avatar_url,
          credits_balance: data.credits_balance,
          rc_customer_id: data.rc_customer_id,
          created_at: data.created_at,
        };
        set({ user: profile });
        await setDeviceRemainingCredits(data.credits_balance);
        await identifyUser(profile.id);
      }
    } catch (err) {
      console.warn("Could not refresh profile from Supabase:", err);
    }
  },

  signInWithEmail: async (email, password) => {
    try {
      set({ isLoading: true, error: null });
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) throw error;
      set({ session: data.session });
      if (data.session?.user) {
        await get().syncDeviceCreditsWithServer(data.session.user.id);
      }
      await get().refreshProfile();
      return true;
    } catch (err: any) {
      set({ error: err.message || "Failed to sign in" });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },

  signUpWithEmail: async (email, password, username) => {
    try {
      set({ isLoading: true, error: null });
      await pendingCreditSync;
      const deviceId = await getOrCreateDeviceId();
      await getDeviceRemainingCredits();

      if (get().session?.user?.is_anonymous) {
        // Email must be verified before a password can be attached to a guest.
        const { error } = await supabase.auth.updateUser({ email }, {
          emailRedirectTo: "directmemoir://auth/callback",
        });
        if (error) throw error;
        return true;
      }

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            username,
            device_id: deviceId,
          },
        },
      });
      if (error) throw error;
      set({ session: data.session });

      if (data.session?.user) {
        await get().syncDeviceCreditsWithServer(data.session.user.id);
      }
      await get().refreshProfile();
      return true;
    } catch (err: any) {
      set({ error: err.message || "Failed to create account" });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },

  handleOAuthCallback: async (url: string) => {
    try {
      set({ isLoading: true, error: null });
      // Supabase OAuth callback can return tokens in hash fragment (#access_token=...&refresh_token=...)
      // or as query parameters (?code=... or ?access_token=...)
      let accessToken: string | null = null;
      let refreshToken: string | null = null;
      let code: string | null = null;

      if (url.includes("#")) {
        const hash = url.split("#")[1];
        const params = new URLSearchParams(hash);
        accessToken = params.get("access_token");
        refreshToken = params.get("refresh_token");
      }

      if (!accessToken && url.includes("?")) {
        const query = url.split("?")[1]?.split("#")[0];
        const params = new URLSearchParams(query);
        accessToken = params.get("access_token");
        refreshToken = params.get("refresh_token");
        code = params.get("code");
      }

      if (accessToken && refreshToken) {
        const { data, error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (error) throw error;
        set({ session: data.session });
        if (data.session?.user) {
          await get().syncDeviceCreditsWithServer(data.session.user.id);
          await get().refreshProfile();
        }
        return true;
      } else if (code) {
        const { data, error } =
          await supabase.auth.exchangeCodeForSession(code);
        if (error) throw error;
        set({ session: data.session });
        if (data.session?.user) {
          await get().syncDeviceCreditsWithServer(data.session.user.id);
          await get().refreshProfile();
        }
        return true;
      }
      return false;
    } catch (err: any) {
      console.warn("OAuth callback session exchange error:", err);
      set({ error: err.message || "Failed to authenticate from browser" });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },

  signInWithGoogle: async () => {
    try {
      set({ isLoading: true, error: null });
      const redirectTo = "directmemoir://auth/callback";
      const { data, error } = await (get().session?.user?.is_anonymous
        ? supabase.auth.linkIdentity.bind(supabase.auth)
        : supabase.auth.signInWithOAuth.bind(supabase.auth))({
        provider: "google",
        options: {
          redirectTo,
          skipBrowserRedirect: true,
        },
      });
      if (error) throw error;
      if (!data?.url)
        throw new Error("No authorization URL returned by Google provider.");

      const result = await WebBrowser.openAuthSessionAsync(
        data.url,
        redirectTo,
      );
      if (result.type === "success" && result.url) {
        return await get().handleOAuthCallback(result.url);
      }
      return false;
    } catch (err: any) {
      set({ error: err.message || "Failed to sign in with Google" });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },

  signInWithApple: async () => {
    try {
      set({ isLoading: true, error: null });
      const redirectTo = "directmemoir://auth/callback";
      const { data, error } = await (get().session?.user?.is_anonymous
        ? supabase.auth.linkIdentity.bind(supabase.auth)
        : supabase.auth.signInWithOAuth.bind(supabase.auth))({
        provider: "apple",
        options: {
          redirectTo,
          skipBrowserRedirect: true,
        },
      });
      if (error) throw error;
      if (!data?.url)
        throw new Error("No authorization URL returned by Apple provider.");

      const result = await WebBrowser.openAuthSessionAsync(
        data.url,
        redirectTo,
      );
      if (result.type === "success" && result.url) {
        return await get().handleOAuthCallback(result.url);
      }
      return false;
    } catch (err: any) {
      set({ error: err.message || "Failed to sign in with Apple" });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },

  updateProfile: async (updates: {
    username?: string;
    avatar_url?: string;
  }) => {
    const { user, session } = get();
    if (!user) return false;

    const newProfile: UserProfile = {
      ...user,
      ...(updates.username ? { username: updates.username } : {}),
      ...(updates.avatar_url !== undefined ? { avatar_url: updates.avatar_url } : {}),
    };

    if (session?.user) {
      try {
        const { data, error } = await supabase
          .from("profiles")
          .update(updates)
          .eq("id", session.user.id)
          .select("id")
          .single();
        if (error || !data) throw error || new Error("Profile was not updated");
      } catch (err) {
        console.warn("Failed to update remote profile:", err);
        return false;
      }
    } else {
      await AsyncStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(newProfile));
    }
    set({ user: newProfile });
    return true;
  },

  deductCreditOnServer: (userId) => queueCreditSync(async () => {
    const { data, error } = await supabase.rpc("deduct_film_credit", {
      p_user_id: userId,
    });
    if (error) throw error;
    if (data !== true) throw new Error("Server declined credit deduction");
  }),

  updateCreditsLocally: (delta, options) => {
    const { user, session } = get();
    if (!user || !Number.isSafeInteger(delta) || delta === 0) return;
    // Rewards and generation refunds are server-owned; never mint positive credits.
    if (delta > 0 && session?.user) {
      void get().refreshProfile();
      return;
    }
    const newBalance = Math.max(0, user.credits_balance + delta);
    const updated = { ...user, credits_balance: newBalance };
    set({ user: updated });

    if (!session?.user) {
      void AsyncStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(updated))
        .catch((error) => console.warn("Could not cache guest credits:", error));
    }
    void setDeviceRemainingCredits(newBalance)
      .catch((error) => console.warn("Could not cache device credits:", error));

    // Already-persisted operations (such as purchases) opt out of another RPC.
    const userId = session?.user?.id;
    if (options?.syncToServer === false || !userId || userId !== user.id) return;
    if (delta < 0) {
      for (let i = 0; i < Math.abs(delta); i++) {
        void get().deductCreditOnServer(userId);
      }
    }
  },

  signOut: async () => {
    await supabase.auth.signOut().catch(() => {});
    await AsyncStorage.removeItem(GUEST_STORAGE_KEY);
    set({ user: null, session: null, error: null });
  },

  changePassword: async (newPassword: string) => {
    const { session } = get();
    if (!session?.user) {
      return {
        success: false,
        error: "You must be signed in with an account to change your password.",
      };
    }
    try {
      set({ isLoading: true, error: null });
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (error) {
        return { success: false, error: error.message };
      }
      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        error: err.message || "Failed to update password",
      };
    } finally {
      set({ isLoading: false });
    }
  },

  deleteAccount: async () => {
    try {
      set({ isLoading: true, error: null });
      const { session } = get();
      if (!session?.user?.id) throw new Error("Sign in again before deleting your account.");

      const { data, error } = await supabase.functions.invoke("delete-account", {
        body: {},
      });
      let serverMessage = typeof data?.error === "string" ? data.error : null;
      if (error && !serverMessage) {
        const response = (error as any).context;
        if (response && typeof response.clone === "function") {
          const details = await response.clone().json().catch(() => null);
          if (typeof details?.error === "string") serverMessage = details.error;
        }
      }
      if (error || data?.success !== true) {
        throw new Error(serverMessage || "Account deletion was not confirmed. Your account is still active.");
      }

      // The server already removed the Auth user. Clear this device's session
      // locally without depending on a remote sign-out for the deleted account.
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      try {
        await clearDeletedAccountLocalData(session.user.id);
        await AsyncStorage.removeItem(GUEST_STORAGE_KEY);
        await AsyncStorage.removeItem(DEVICE_CLAIMED_KEY);
        await AsyncStorage.removeItem(DEVICE_CREDITS_KEY);
      } catch (localCleanupError) {
        // Server deletion is confirmed; a local cache failure must not tell the
        // user that the account remains active.
        console.warn("Could not clear every local account cache:", localCleanupError);
      }

      set({ user: null, session: null, error: null });
      return true;
    } catch (err: any) {
      const message = err.message || "Account deletion failed. Your account is still active.";
      console.error("Delete account error:", message);
      set({ error: message });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },
}));
