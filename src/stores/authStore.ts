// Zustand Auth Store: Supabase Session, Profiles, Credits & Multi-Provider Auth
import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../services/supabase';
import { identifyUser, initRevenueCat } from '../services/revenuecat';
import { UserProfile } from '../types';

interface AuthState {
  user: UserProfile | null;
  session: any | null;
  isLoading: boolean;
  error: string | null;
  
  initialize: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<boolean>;
  signUpWithEmail: (email: string, password: string, username: string) => Promise<boolean>;
  signInWithGoogle: () => Promise<boolean>;
  signInWithApple: () => Promise<boolean>;
  signInAsGuest: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateCreditsLocally: (delta: number) => void;
  signOut: () => Promise<void>;
}

const GUEST_STORAGE_KEY = '@cinerelay_guest_profile';

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  session: null,
  isLoading: true,
  error: null,

  initialize: async () => {
    try {
      set({ isLoading: true, error: null });

      // Check Supabase session
      const { data: { session }, error } = await supabase.auth.getSession();

      if (session?.user) {
        set({ session });
        await get().refreshProfile();
      } else {
        // Check for cached guest profile
        const cachedGuest = await AsyncStorage.getItem(GUEST_STORAGE_KEY);
        if (cachedGuest) {
          const profile: UserProfile = JSON.parse(cachedGuest);
          set({ user: profile, session: null });
          await initRevenueCat(profile.id);
        } else {
          // Auto-start as Guest for zero-friction exploration
          await get().signInAsGuest();
        }
      }

      // Listen to auth state changes
      supabase.auth.onAuthStateChange(async (_event, newSession) => {
        set({ session: newSession });
        if (newSession?.user) {
          await get().refreshProfile();
        }
      });
    } catch (err: any) {
      console.warn('Auth init warning:', err);
      // Ensure guest access is always available
      if (!get().user) {
        await get().signInAsGuest();
      }
    } finally {
      set({ isLoading: false });
    }
  },

  refreshProfile: async () => {
    const { session, user: currentUser } = get();
    const userId = session?.user?.id || currentUser?.id;
    if (!userId) return;

    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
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
        await identifyUser(profile.id);
      }
    } catch (err) {
      console.warn('Could not refresh profile from Supabase:', err);
    }
  },

  signInWithEmail: async (email, password) => {
    try {
      set({ isLoading: true, error: null });
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      set({ session: data.session });
      await get().refreshProfile();
      return true;
    } catch (err: any) {
      set({ error: err.message || 'Failed to sign in' });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },

  signUpWithEmail: async (email, password, username) => {
    try {
      set({ isLoading: true, error: null });
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { username },
        },
      });
      if (error) throw error;
      set({ session: data.session });
      await get().refreshProfile();
      return true;
    } catch (err: any) {
      set({ error: err.message || 'Failed to create account' });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },

  signInWithGoogle: async () => {
    try {
      set({ isLoading: true, error: null });
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: 'cinerelay://auth/callback' },
      });
      if (error) throw error;
      return true;
    } catch (err: any) {
      set({ error: err.message || 'Google sign in failed' });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },

  signInWithApple: async () => {
    try {
      set({ isLoading: true, error: null });
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'apple',
        options: { redirectTo: 'cinerelay://auth/callback' },
      });
      if (error) throw error;
      return true;
    } catch (err: any) {
      set({ error: err.message || 'Apple sign in failed' });
      return false;
    } finally {
      set({ isLoading: false });
    }
  },

  signInAsGuest: async () => {
    // Generate a permanent guest session with 2 free film credits
    const guestId = 'guest_' + Math.random().toString(36).substring(2, 10);
    const guestProfile: UserProfile = {
      id: guestId,
      username: 'Director_' + guestId.slice(-4),
      avatar_url: `https://api.dicebear.com/7.x/bottts/png?seed=${guestId}`,
      credits_balance: 2, // 2 free welcome credits
      created_at: new Date().toISOString(),
    };

    await AsyncStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(guestProfile));
    set({ user: guestProfile, session: null, isLoading: false, error: null });
    await initRevenueCat(guestProfile.id);
  },

  updateCreditsLocally: (delta: number) => {
    const { user } = get();
    if (!user) return;
    const newBalance = Math.max(0, user.credits_balance + delta);
    const updated = { ...user, credits_balance: newBalance };
    set({ user: updated });
    AsyncStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(updated));
  },

  signOut: async () => {
    await supabase.auth.signOut().catch(() => {});
    await AsyncStorage.removeItem(GUEST_STORAGE_KEY);
    set({ user: null, session: null });
    await get().signInAsGuest();
  },
}));
