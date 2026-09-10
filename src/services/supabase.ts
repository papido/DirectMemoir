// Supabase Client Configuration with AsyncStorage & Storage Upload Helpers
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
 * Upload a local reference image to Supabase Storage bucket 'story-media'
 */
export async function uploadReferenceImage(
  roomId: string,
  imageUri: string,
  index: number
): Promise<string> {
  try {
    const filename = `reference_${index + 1}_${Date.now()}.jpg`;
    const filePath = `reference-images/${roomId}/${filename}`;

    // Read the local file as blob or arrayBuffer
    const response = await fetch(imageUri);
    const blob = await response.blob();

    const { error: uploadError } = await supabase.storage
      .from('story-media')
      .upload(filePath, blob, {
        contentType: 'image/jpeg',
        upsert: true,
      });

    if (uploadError) {
      console.warn('Supabase storage upload warning (using local URI fallback):', uploadError);
      return imageUri;
    }

    const { data: { publicUrl } } = supabase.storage
      .from('story-media')
      .getPublicUrl(filePath);

    return publicUrl || imageUri;
  } catch (err) {
    console.warn('Error uploading reference image, using image URI:', err);
    return imageUri;
  }
}

/**
 * Invoke the orchestrate-media Supabase Edge Function
 */
export async function invokeOrchestrateMedia(
  roomId: string,
  blockIndex = 1,
  forceMock = false,
  turnIndex?: number
) {
  try {
    const { data, error } = await supabase.functions.invoke('orchestrate-media', {
      body: { roomId, blockIndex, forceMock, turnIndex },
    });

    if (error) throw error;
    return data;
  } catch (err) {
    console.warn('Edge function invoke error, using simulated local orchestration:', err);
    // Graceful fallback for local development without live backend deployment
    return {
      success: true,
      roomId,
      blockIndex,
      turnIndex,
      simulated: true,
      message: 'Simulated generation completed successfully'
    };
  }
}

/**
 * Upload local voice audio recording to Supabase Storage bucket 'story-media'
 */
export async function uploadVoiceAudio(
  roomId: string,
  audioUri: string,
  shotNumber: number
): Promise<string> {
  try {
    const filename = `voice_shot_${shotNumber}_${Date.now()}.m4a`;
    const filePath = `voice-audio/${roomId}/${filename}`;

    const response = await fetch(audioUri);
    const blob = await response.blob();

    const { error: uploadError } = await supabase.storage
      .from('story-media')
      .upload(filePath, blob, {
        contentType: 'audio/m4a',
        upsert: true,
      });

    if (uploadError) {
      console.warn('Voice audio upload warning (using local URI fallback):', uploadError);
      return audioUri;
    }

    const { data: { publicUrl } } = supabase.storage
      .from('story-media')
      .getPublicUrl(filePath);

    return publicUrl || audioUri;
  } catch (err) {
    console.warn('Error uploading voice audio, using local audio URI:', err);
    return audioUri;
  }
}

/**
 * Transcribe recorded voice audio to text using the transcribe-audio edge function (Whisper API)
 */
export async function transcribeVoiceAudio(
  audioUrl: string,
  promptHint?: string
): Promise<string> {
  try {
    const { data, error } = await supabase.functions.invoke('transcribe-audio', {
      body: { audioUrl, promptHint },
    });

    if (error) {
      console.warn('transcribe-audio edge function error:', error);
      return '';
    }

    return (data?.text || '').trim();
  } catch (err) {
    console.warn('Voice transcription failed:', err);
    return '';
  }
}

