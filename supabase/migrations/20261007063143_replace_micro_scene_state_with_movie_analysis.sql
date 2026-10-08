-- New movies store one immutable analysis. Keep legacy records readable.
ALTER TABLE public.micro_scene_stories
  ADD COLUMN movie_analysis jsonb
    CHECK (movie_analysis IS NULL OR jsonb_typeof(movie_analysis) = 'object'),
  ALTER COLUMN blueprint DROP NOT NULL,
  ALTER COLUMN initial_state DROP NOT NULL,
  ALTER COLUMN story_state DROP NOT NULL;

ALTER TABLE public.micro_scene_stories
  ADD CONSTRAINT micro_scene_stories_has_movie_plan CHECK (
    movie_analysis IS NOT NULL OR
    (blueprint IS NOT NULL AND initial_state IS NOT NULL AND story_state IS NOT NULL)
  );

COMMENT ON COLUMN public.micro_scene_stories.movie_analysis IS
  'Single GPT movie analysis: title, intro hook, three act scenes with video prompts, and outro moral.';
