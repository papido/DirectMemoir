// Zustand Auth Store: Supabase Session, Profiles, Device-Bound Credits & Multi-Provider Auth
import { create } from "zustand";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as WebBrowser from "expo-web-browser";
import { supabase } from "../services/supabase";
import { identifyUser, initRevenueCat } from "../services/revenuecat";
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
  signInAsGuest: () => Promise<void>;
  updateProfile: (updates: {
    username?: string;
    avatar_url?: string;
  }) => Promise<boolean>;
  updateCreditsLocally: (delta: number) => void;
  refreshProfile: () => Promise<void>;
  syncDeviceCreditsWithServer: (userId: string) => Promise<number>;
  signOut: () => Promise<void>;
  changePassword: (newPassword: string) => Promise<{ success: boolean; error?: string }>;
  deleteAccount: () => Promise<boolean>;
}

const GUEST_STORAGE_KEY = "@cinerelay_guest_profile";
const DEVICE_ID_KEY = "@cinerelay_device_id";
const DEVICE_CREDITS_KEY = "@cinerelay_device_credits_ledger";
const DEVICE_CLAIMED_KEY = "@cinerelay_device_welcome_claimed";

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
 * Get device-bound remaining free welcome credits (max 2 trial credits once per device)
 */
export async function getDeviceRemainingCredits(): Promise<number> {
  const claimed = await AsyncStorage.getItem(DEVICE_CLAIMED_KEY);
  if (!claimed) {
    // First time on this device -> Grant 2 free scene trial credits and mark claimed
    await AsyncStorage.setItem(DEVICE_CLAIMED_KEY, "true");
    await AsyncStorage.setItem(DEVICE_CREDITS_KEY, "2");
    return 2;
  }
  // If device had the legacy 1-credit initial grant before creating/spending credits, migrate to 2
  const upgraded = await AsyncStorage.getItem("@cinerelay_welcome_v2_upgraded");
  if (!upgraded) {
    await AsyncStorage.setItem("@cinerelay_welcome_v2_upgraded", "true");
    const current = await AsyncStorage.getItem(DEVICE_CREDITS_KEY);
    if (current === "1") {
      await AsyncStorage.setItem(DEVICE_CREDITS_KEY, "2");
      return 2;
    }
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
          "Could not fetch Supabase session, continuing in guest/offline mode:",
          e,
        );
      }

      if (session?.user) {
        set({ session });
        await get().syncDeviceCreditsWithServer(session.user.id);
        await get().refreshProfile();
      } else {
        // Check for cached guest profile
        const cachedGuest = await AsyncStorage.getItem(GUEST_STORAGE_KEY);
        if (cachedGuest) {
          let profile: UserProfile = JSON.parse(cachedGuest);
          // Upgrade legacy non-uuid guest ID so it works cleanly with Postgres UUID columns
          if (
            !profile.id ||
            profile.id.startsWith("guest_") ||
            profile.id.length !== 36
          ) {
            profile = { ...profile, id: generateUUID() };
            await AsyncStorage.setItem(
              GUEST_STORAGE_KEY,
              JSON.stringify(profile),
            );
          }
          const deviceCredits = await getDeviceRemainingCredits();
          const updatedProfile = {
            ...profile,
            credits_balance: Math.min(profile.credits_balance, deviceCredits),
          };
          set({ user: updatedProfile, session: null });
          await initRevenueCat(profile.id);
        } else {
          // Do not auto sign-in; keep user: null so AuthScreen is shown
          set({ user: null, session: null });
        }
      }

      // Listen to auth state changes
      supabase.auth.onAuthStateChange(async (_event, newSession) => {
        set({ session: newSession });
        if (newSession?.user) {
          await get().syncDeviceCreditsWithServer(newSession.user.id);
          await get().refreshProfile();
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
    if (!userId) return;

    try {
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
      const deviceId = await getOrCreateDeviceId();
      const localDeviceCredits = await getDeviceRemainingCredits();

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            username,
            device_id: deviceId,
            initial_device_credits: localDeviceCredits,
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
      const { data, error } = await supabase.auth.signInWithOAuth({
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
      const { data, error } = await supabase.auth.signInWithOAuth({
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

  signInAsGuest: async () => {
    set({ isLoading: true });
    const deviceId = await getOrCreateDeviceId();
    const guestId = generateUUID();
    const guestShort = guestId.substring(0, 4).toUpperCase();
    const remainingCredits = await getDeviceRemainingCredits();

    const guestProfile: UserProfile = {
      id: guestId,
      username: `Director_${guestShort}`,
      avatar_url: `https://api.dicebear.com/7.x/bottts/png?seed=${guestId}`,
      credits_balance: remainingCredits,
      created_at: new Date().toISOString(),
    };

    await AsyncStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(guestProfile));
    set({
      user: guestProfile,
      session: null,
      isLoading: false,
      error: null,
      deviceId,
    });
    await initRevenueCat(guestProfile.id);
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
      ...(updates.avatar_url ? { avatar_url: updates.avatar_url } : {}),
    };

    set({ user: newProfile });

    if (session?.user) {
      try {
        await supabase
          .from("profiles")
          .update(updates)
          .eq("id", session.user.id);
      } catch (err) {
        console.warn("Failed to update remote profile:", err);
      }
    } else {
      await AsyncStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(newProfile));
    }
    return true;
  },

  updateCreditsLocally: (delta: number) => {
    const { user } = get();
    if (!user) return;
    const newBalance = Math.max(0, user.credits_balance + delta);
    const updated = { ...user, credits_balance: newBalance };
    set({ user: updated });

    // Update local guest storage and persistent device credits ledger
    AsyncStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(updated));
    setDeviceRemainingCredits(newBalance);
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
      const { error } = await supabase.auth.updateUser({ password: newPassword });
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

      if (session?.user?.id) {
        try {
          const { error: rpcError } = await supabase.rpc("delete_user_account");
          if (rpcError) {
            console.warn("RPC delete_user_account fallback:", rpcError);
            await supabase
              .from("room_members")
              .delete()
              .eq("user_id", session.user.id);
            await supabase
              .from("story_turns")
              .delete()
              .eq("user_id", session.user.id);
            await supabase
              .from("profiles")
              .delete()
              .eq("id", session.user.id);
          }
        } catch (e) {
          console.warn("Error during remote account deletion:", e);
        }
      }

      await supabase.auth.signOut().catch(() => {});
      await AsyncStorage.removeItem(GUEST_STORAGE_KEY);
      await AsyncStorage.removeItem(DEVICE_CLAIMED_KEY);
      await AsyncStorage.removeItem(DEVICE_CREDITS_KEY);

      set({ user: null, session: null, error: null });
      return true;
    } catch (err: any) {
      console.error("Delete account error:", err);
      set({ error: err.message || "Failed to delete account" });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },
}));
