// CineRelay Core Type Definitions

export type RoomStatus = 'lobby' | 'in_progress' | 'generating_media' | 'completed';

export type TrackStatus = 'generating' | 'selection_pending' | 'separating' | 'ready' | 'failed';

export type VocalistType = 'male' | 'female';

export type ProjectType = 'normal_scene' | 'music_video';

export type DurationMode = '30s' | '2m';

export interface UserProfile {
  id: string;
  username: string;
  avatar_url?: string;
  credits_balance: number;
  rc_customer_id?: string;
  device_id?: string;
  created_at?: string;
}

export interface CandidateTrack {
  index: number;
  id: string;
  title: string;
  audio_url: string;
  image_url?: string;
  duration?: number;
  tags?: string[];
}

export interface AudioSegment {
  id: string;
  track_id: string;
  room_id?: string | null;
  segment_number: number;
  start_time: number;
  end_time: number;
  audio_segment_url: string;
  vocal_segment_url?: string | null;
  instrumental_segment_url?: string | null;
  is_chorus?: boolean;
  segment_type?: string;
  status: string;
  created_at?: string;
}

export interface AudioTrack {
  id: string;
  user_id: string;
  task_id?: string | null;
  title?: string | null;
  prompt: string;
  tags?: string[];
  vocalist_type?: VocalistType;
  duration_mode?: DurationMode;
  candidate_tracks?: CandidateTrack[];
  selected_track_index?: number;
  status: TrackStatus;
  full_audio_path?: string | null;
  vocals_path?: string | null;
  instrumental_path?: string | null;
  chorus_audio_path?: string | null;
  chorus_start_time?: number;
  chorus_end_time?: number;
  duration_seconds?: number;
  audio_metadata?: Record<string, any>;
  metadata?: Record<string, any>;
  error_message?: string | null;
  created_at: string;
  updated_at: string;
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
  master_video_url?: string | null;
  reference_images?: string[]; // 1 to 2 uploaded reference / character images
  character_a_url?: string | null;
  original_character_a_url?: string | null;
  character_b_url?: string | null;
  character_a_desc?: string | null;
  character_b_desc?: string | null;
  audio_track_id?: string | null; // Associated custom Suno v5.5 + Demucs stems track
  duration_mode?: DurationMode;
  project_type?: ProjectType;
  block_video_urls?: string[]; // Array of 30s milestone video URLs (up to 4 for 2m cut)
  current_block_index?: number; // 1 to 4
  last_frame_url?: string | null;
  video_expires_at?: string | null;
  video_expired?: boolean;
  current_scene_title?: string | null;
  movie_id?: string | null;
  target_scene_index?: number;
  created_at: string;
  members_count?: number;
}

export interface ShortMovieItem {
  id: string;
  title: string;
  project_type: ProjectType;
  duration_mode: DurationMode;
  genre?: string;
  created_at: string;
  final_video_url?: string | null;
  master_video_url?: string | null;
  turns?: any[];
  character_a_url?: string | null;
  original_character_a_url?: string | null;
  character_b_url?: string | null;
  character_a_desc?: string | null;
  character_b_desc?: string | null;
  reference_images?: string[];
  block_video_urls?: string[] | null;
  last_frame_url?: string | null;
}

export interface StoryTurn {
  id: string;
  room_id: string;
  user_id: string;
  turn_index: number;
  scene_text: string;
  generated_lyrics?: string | null;
  clip_video_url?: string | null;
  last_frame_url?: string | null; // Extracted last frame of this clip
  reference_image_urls?: string[]; // Reference images used for this turn
  audio_segment_url?: string | null; // 10s audio segment for this turn
  shot_1_subject?: string | null;
  shot_1_camera?: string | null;
  shot_1_action?: string | null;
  shot_1_dialogue?: string | null;
  shot_1_sound?: string | null;
  shot_1_audio_url?: string | null;
  shot_1_video_url?: string | null;
  shot_2_subject?: string | null;
  shot_2_camera?: string | null;
  shot_2_action?: string | null;
  shot_2_dialogue?: string | null;
  shot_2_sound?: string | null;
  shot_2_audio_url?: string | null;
  shot_2_video_url?: string | null;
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
