ALTER TABLE public.micro_scene_stories
  ADD COLUMN scene_assignments jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(scene_assignments) = 'object');
