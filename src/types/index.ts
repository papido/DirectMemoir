// DirectMemoir Core Type Definitions

export type RoomStatus = 'lobby' | 'in_progress' | 'generating_media' | 'completed';

// Keep the legacy value so saved Friends Highlights movies remain readable.
export type ProjectType = 'friends_highlights' | 'micro_scene' | 'friend_scene';

export type DurationMode = '30s';

export interface MovieSceneBreakdown {
  title: string;
  visual_description: string;
  video_prompt: string;
}

export interface MovieAnalysis {
  movie_title: string;
  /** Optional user-edited title shown on the intro picture. */
  intro_title?: string;
  intro_hook: string;
  scene_1_act1: MovieSceneBreakdown;
  scene_2_act2: MovieSceneBreakdown;
  /** Current four-scene plan: Scene 3 is the Act 2 turning point. */
  scene_3_act2?: MovieSceneBreakdown;
  /** Read compatibility for three-scene movie plans. */
  scene_3_act3?: MovieSceneBreakdown;
  scene_4_act3?: MovieSceneBreakdown;
  outro_moral: string;
}

export interface MicroSceneStory {
  final_cut?: {
    master_video_url: string;
    final_video_url: string;
    master_watermarked_url: string | null;
    final_stitch_at: string;
    final_stitch_scene_indices: number[];
    final_stitch_includes_story_cards: boolean;
    restitches_used: number;
    is_watermarked: boolean;
  } | null;
  created_by?: string;
  intro_title_edited_by?: string | null;
  intro_title_editor_username?: string | null;
  epilogue_edited_by?: string | null;
  epilogue_editor_username?: string | null;
  project_type?: 'micro_scene' | 'friend_scene';
  scene_clips?: Record<string, StoryTurn>;
  room_id: string;
  movie_id: string;
  seed_text: string;
  movie_analysis?: MovieAnalysis | null;
  // Read compatibility for movies created before movie analysis was introduced.
  blueprint?: {
    title: string;
    premise: string;
    characters: { name: string; role: string; description: string }[];
    endingTarget: string;
    scenePlan: { scene: number; beat: string }[];
    genre: string;
    worldRules: string[];
    importantObjects: string[];
  } | null;
  scene_inputs?: Record<string, string>;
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
  invite_code?: string | null;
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
  scene_count?: number; // Frozen scene count: 3 for legacy Micro-Scenes, 4 for new ones, up to 6 for Friends Highlights
  block_video_urls?: string[]; // Array of 30s milestone video URLs
  current_block_index?: number; // Client-only scene index; not a story_rooms column.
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
  scene_claims?: Record<string, { user_id: string; username: string; reserved_at?: string }>;
  final_stitch_at?: string | null;
  final_stitch_scene_indices?: number[] | null;
  final_stitch_includes_story_cards?: boolean | null;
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
  scene_count?: number; // Frozen scene count: 3 for legacy Micro-Scenes, 4 for new ones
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
  final_stitch_scene_indices?: number[] | null;
  final_stitch_includes_story_cards?: boolean | null;
  final_stitch_skipped?: boolean;
  restitches_used?: number;
  last_scene_rendered_at?: string | null;
  video_expires_at?: string | null;
  empty_since_at?: string | null;
}

export interface SceneReferenceComposition {
  kind: "person_composite";
  intro_image_url: string;
  person_image_url: string;
  pipeline_version: 1 | 2;
  instance_id: number;
  /** Private storage path; never persist its signed download URL in crew data. */
  reference_path?: string;
}

export interface StoryTurn {
  id: string;
  room_id: string;
  user_id: string;
  turn_index: number;
  scene_text: string;
  generated_lyrics?: string | null;
  /** Voiceover embedded in the scene MP4, including scene exports and stitches. */
  narration_text?: string | null;
  narration_model?: string | null;
  narration_voice?: string | null;
  clip_video_url?: string | null;
  watermarked_clip_url?: string | null;
  last_frame_url?: string | null; // Extracted last frame of this clip
  reference_image_urls?: string[]; // Reference images used for this turn
  reference_composition?: SceneReferenceComposition;
  /** Owner-bound private original picture; never a signed URL. */
  reference_picture_path?: string;
  audio_segment_url?: string | null; // Audio segment for this scene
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
