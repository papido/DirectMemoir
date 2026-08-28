// Supabase Client Configuration with AsyncStorage & Session Persistence
import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

// Environment variables or fallback defaults for zero-friction setup
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://xyzcompany.supabase.co';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.dummy_anon_key';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});

/**
 * Invoke the orchestrate-media Supabase Edge Function
 */
export async function invokeOrchestrateMedia(roomId: string, forceMock = false) {
  try {
    const { data, error } = await supabase.functions.invoke('orchestrate-media', {
      body: { roomId, forceMock },
    });

    if (error) throw error;
    return data;
  } catch (err) {
    console.warn('Edge function invoke error, using simulated local orchestration:', err);
    // Graceful fallback for local development without live backend deployment
    return {
      success: true,
      roomId,
      simulated: true,
      message: 'Simulated generation completed successfully'
    };
  }
}
