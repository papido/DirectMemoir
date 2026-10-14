-- Record which scenes and generated story cards were included in a final stitch.
-- NULL means older stitches have no recorded inclusion metadata.
ALTER TABLE public.story_rooms
  ADD COLUMN IF NOT EXISTS final_stitch_includes_story_cards boolean DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS final_stitch_scene_indices integer[] DEFAULT NULL;
