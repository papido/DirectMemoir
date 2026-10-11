-- Personal source pictures are owner-only, separate from shared movie stories.
CREATE TABLE public.personal_scene_pictures (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  room_id uuid NOT NULL,
  movie_id text NOT NULL,
  storage_path text NOT NULL CHECK (storage_path LIKE user_id::text || '/' || room_id::text || '/%'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, room_id, movie_id),
  FOREIGN KEY (room_id, movie_id) REFERENCES public.micro_scene_stories(room_id, movie_id) ON DELETE CASCADE
);
CREATE INDEX personal_scene_pictures_movie_idx ON public.personal_scene_pictures(room_id, movie_id);
ALTER TABLE public.personal_scene_pictures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.personal_scene_pictures FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.personal_scene_pictures TO authenticated;
GRANT ALL ON public.personal_scene_pictures TO service_role;
CREATE POLICY "Owners read personal scene pictures" ON public.personal_scene_pictures
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.micro_scene_stories s
    WHERE s.room_id = personal_scene_pictures.room_id AND s.movie_id = personal_scene_pictures.movie_id
  ));

INSERT INTO storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
VALUES ('personal-scene-pictures', 'personal-scene-pictures', false, 6000000, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 6000000, allowed_mime_types = ARRAY['image/jpeg'];
CREATE POLICY "Owners download personal scene pictures" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'personal-scene-pictures' AND
    (storage.foldername(name))[1] = (SELECT auth.uid())::text AND EXISTS (
      SELECT 1 FROM public.personal_scene_pictures p
      WHERE p.user_id = (SELECT auth.uid()) AND
        (storage.foldername(name))[2] = p.room_id::text
    )
  );
-- Restrictive policies prevent any broader existing Storage policy from granting access.
CREATE POLICY "Personal pictures remain owner only" ON storage.objects
  AS RESTRICTIVE FOR SELECT TO PUBLIC USING (bucket_id <> 'personal-scene-pictures' OR (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text AND EXISTS (
      SELECT 1 FROM public.personal_scene_pictures p WHERE p.user_id = (SELECT auth.uid())
        AND (storage.foldername(name))[2] = p.room_id::text
    )
  ));
CREATE POLICY "Personal pictures require moderated upload" ON storage.objects
  AS RESTRICTIVE FOR INSERT TO PUBLIC WITH CHECK (bucket_id <> 'personal-scene-pictures');
CREATE POLICY "Personal pictures are server updated" ON storage.objects
  AS RESTRICTIVE FOR UPDATE TO PUBLIC USING (bucket_id <> 'personal-scene-pictures')
  WITH CHECK (bucket_id <> 'personal-scene-pictures');
CREATE POLICY "Personal pictures are server removed" ON storage.objects
  AS RESTRICTIVE FOR DELETE TO PUBLIC USING (bucket_id <> 'personal-scene-pictures');
-- Writes are server-only, after moderation. Never infer an owner for old shared uploads.
-- Remove legacy source URLs and their provenance from the shared movie record.
UPDATE public.micro_scene_stories
SET scene_clips = COALESCE((
  SELECT jsonb_object_agg(entry.key, CASE
    WHEN entry.value ? 'reference_composition' OR
      (custom_intro_image_url IS NOT NULL AND entry.value->'reference_image_urls' ? custom_intro_image_url)
    THEN (entry.value - 'reference_composition') || jsonb_build_object('reference_image_urls',
      CASE WHEN intro_image_url IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(intro_image_url) END)
    ELSE entry.value END)
  FROM jsonb_each(scene_clips) entry
), '{}'::jsonb), custom_intro_image_url = NULL;
ALTER TABLE public.micro_scene_stories ADD CONSTRAINT custom_intro_picture_is_private
  CHECK (custom_intro_image_url IS NULL);
