// DirectMemoir Core Type Definitions

export type RoomStatus = 'lobby' | 'in_progress' | 'generating_media' | 'completed';

// Keep the legacy value so saved Friends Highlights movies remain readable.
export type ProjectType = 'friends_highlights' | 'micro_scene';

export type DurationMode = '30s';

export interface MicroSceneStory {
  room_id: string;
  movie_id: string;
  seed_text: string;
  blueprint: {
    title: string;
    premise: string;
    characters: { name: string; role: string; description: string }[];
    endingTarget: string;
    scenePlan: { scene: number; beat: string }[];
    genre: string;
    worldRules: string[];
    importantObjects: string[];
  };
  story_state: {
    currentScene: number;
    events: string[];
    characterKnowledge: Record<string, string[]>;
    unresolvedThreads: string[];
    userChoices: string[];
    relationshipChanges: string[];
  };
  scene_deltas: Record<string, unknown>;
  intro_image_url: string | null;
  outro_image_url: string | null;
  epilogue: string | null;
}

export interface UserProfile {
  id: string;
  username: string;
  avatar_url?: string;
  credits_balance: number;
  rc_customer_id?: string;
  device_id?: string;
  created_at?: string;
}

export interface StoryRoom {
  id: string;
  title: string;
  story?: MicroSceneStory | null;
  story_seed?: string | null;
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
  duration_mode?: DurationMode;
  project_type?: ProjectType;
  scene_count?: number; // Friends Highlights crew size when this movie was created
  block_video_urls?: string[]; // Array of 30s milestone video URLs
  current_block_index?: number; // 1 to 6 for Friends Highlights, 1 to 3 for Micro-Scene
  last_frame_url?: string | null;
  video_expires_at?: string | null;
  video_expired?: boolean;
  current_scene_title?: string | null;
  movie_id?: string | null;
  target_scene_index?: number;
  is_watermarked?: boolean;
  master_watermarked_url?: string | null;
  active_claim_scene_index?: number | null;
  active_claim_user_id?: string | null;
  active_claim_username?: string | null;
  active_claim_expires_at?: string | null;
  final_stitch_at?: string | null;
  restitches_used?: number;
  last_scene_rendered_at?: string | null;
  created_at: string;
  members_count?: number;
}

export interface ShortMovieItem {
  id: string;
  title: string;
  seed_text?: string;
  story?: MicroSceneStory | null;
  project_type: ProjectType;
  scene_count?: number; // Frozen scene count for this short movie
  duration_mode: DurationMode;
  genre?: string;
  created_at: string;
  final_video_url?: string | null;
  master_video_url?: string | null;
  master_watermarked_url?: string | null;
  turns?: any[];
  character_a_url?: string | null;
  original_character_a_url?: string | null;
  character_b_url?: string | null;
  character_a_desc?: string | null;
  character_b_desc?: string | null;
  reference_images?: string[];
  block_video_urls?: string[] | null;
  last_frame_url?: string | null;
  is_watermarked?: boolean;
  active_claim_scene_index?: number | null;
  active_claim_user_id?: string | null;
  active_claim_username?: string | null;
  active_claim_expires_at?: string | null;
  final_stitch_at?: string | null;
  final_stitch_skipped?: boolean;
  restitches_used?: number;
  last_scene_rendered_at?: string | null;
  video_expires_at?: string | null;
  empty_since_at?: string | null;
}

export interface StoryTurn {
  id: string;
  room_id: string;
  user_id: string;
  turn_index: number;
  scene_text: string;
  generated_lyrics?: string | null;
  clip_video_url?: string | null;
  watermarked_clip_url?: string | null;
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
  generated_at?: string | null;
  created_at: string;
  author_profile?: UserProfile;
}

export interface RoomMember {
  room_id: string;
  user_id: string;
  joined_at: string;
  profile?: UserProfile;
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
