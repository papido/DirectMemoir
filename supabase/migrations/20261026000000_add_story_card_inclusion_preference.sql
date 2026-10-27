ALTER TABLE public.micro_scene_stories
  ADD COLUMN IF NOT EXISTS include_story_cards boolean DEFAULT NULL;

COMMENT ON COLUMN public.micro_scene_stories.include_story_cards IS
  'Whether the intro and outro pictures are included in the final movie. NULL preserves the legacy default.';
