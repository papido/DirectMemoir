-- One continuity record per short movie, including movies created in a crew room.
ALTER TABLE public.story_rooms ADD COLUMN story_seed text;

CREATE TABLE public.micro_scene_stories (
  room_id uuid NOT NULL REFERENCES public.story_rooms(id) ON DELETE CASCADE,
  movie_id text NOT NULL,
  seed_text text NOT NULL,
  blueprint jsonb NOT NULL CHECK (jsonb_typeof(blueprint) = 'object'),
  initial_state jsonb NOT NULL CHECK (jsonb_typeof(initial_state) = 'object'),
  story_state jsonb NOT NULL CHECK (jsonb_typeof(story_state) = 'object'),
  scene_deltas jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(scene_deltas) = 'object'),
  scene_inputs jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(scene_inputs) = 'object'),
  intro_image_url text,
  outro_image_url text,
  epilogue text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, movie_id)
);

ALTER TABLE public.micro_scene_stories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.micro_scene_stories FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.micro_scene_stories TO authenticated;
CREATE POLICY "Crew can read their movie stories" ON public.micro_scene_stories
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.room_members m
      WHERE m.room_id = micro_scene_stories.room_id
        AND m.user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.story_rooms r
      WHERE r.id = micro_scene_stories.room_id
        AND r.created_by = (SELECT auth.uid()))
  );
