// CineRelay Core Type Definitions

export type RoomStatus = 'lobby' | 'in_progress' | 'generating_media' | 'completed';

export interface UserProfile {
  id: string;
  username: string;
  avatar_url?: string;
  credits_balance: number;
  rc_customer_id?: string;
  created_at?: string;
}

export interface StoryRoom {
  id: string;
  title: string;
  genre: string;
  bpm: number;
  musical_key: string;
  created_by: string;
  current_turn_user_id: string | null;
  turn_order: string[];
  status: RoomStatus;
  final_song_url: string | null;
  final_video_url: string | null;
  created_at: string;
  members_count?: number;
}

export interface StoryTurn {
  id: string;
  room_id: string;
  user_id: string;
  turn_index: number;
  scene_text: string;
  generated_lyrics?: string | null;
  clip_video_url?: string | null;
  created_at: string;
  author_profile?: UserProfile;
}

export interface RoomMember {
  room_id: string;
  user_id: string;
  joined_at: string;
  profile?: UserProfile;
}

export interface GenreConfig {
  id: string;
  name: string;
  tagline: string;
  description: string;
  defaultBpm: number;
  defaultKey: string;
  accentColor: string;
  gradientColors: [string, string];
  previewAudioUrl: string;
  iconName: string;
}

export interface CreditPackage {
  id: string;
  identifier: string; // RevenueCat product identifier
  title: string;
  subtitle: string;
  credits: number;
  priceString: string;
  popular?: boolean;
  bestValue?: boolean;
}
