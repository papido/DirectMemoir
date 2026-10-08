ALTER TABLE public.micro_scene_stories
  ADD COLUMN intro_image_retake_count integer NOT NULL DEFAULT 0
    CHECK (intro_image_retake_count BETWEEN 0 AND 5);
