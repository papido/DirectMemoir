-- Add shot_1_video_url and shot_2_video_url to story_turns for 2-shot scene separation
ALTER TABLE public.story_turns
ADD COLUMN IF NOT EXISTS shot_1_video_url text,
ADD COLUMN IF NOT EXISTS shot_2_video_url text;
