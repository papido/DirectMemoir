-- Friends Highlights and Micro-Scene source clips share a seven-day lifetime.
-- Stitched master cuts in both modes have no scheduled expiration.
UPDATE public.story_rooms
SET video_expires_at = NULL
WHERE project_type = 'friends_highlights'
  AND video_expired IS NOT TRUE
  AND (
    master_video_url IS NOT NULL
    OR final_stitch_at IS NOT NULL
    OR final_video_url ~ '/master_film_[^/]+\.mp4'
  );

-- The database cron removes legacy Supabase Storage objects and stale scene
-- references. Keep last_scene_rendered_at until the R2-aware Edge cleanup runs
-- successfully, so it can retry after an Edge or R2 failure.
CREATE OR REPLACE FUNCTION public.cleanup_expired_videos()
RETURNS TABLE (
  purged_room_id uuid,
  purged_storage_path text,
  purge_reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  room_record RECORD;
  storage_record RECORD;
BEGIN
  FOR room_record IN
    SELECT id, project_type
    FROM public.story_rooms
    WHERE project_type IN ('friends_highlights', 'micro_scene')
      AND last_scene_rendered_at IS NOT NULL
      AND last_scene_rendered_at < (now() - interval '7 days')
  LOOP
    FOR storage_record IN
      SELECT name
      FROM storage.objects
      WHERE bucket_id = 'story-media'
        AND name LIKE 'rooms/' || room_record.id || '/%scene_%'
    LOOP
      DELETE FROM storage.objects
      WHERE bucket_id = 'story-media'
        AND name = storage_record.name;

      purged_room_id := room_record.id;
      purged_storage_path := storage_record.name;
      purge_reason := room_record.project_type || '_7_days_after_generation';
      RETURN NEXT;
    END LOOP;

    UPDATE public.story_rooms
    SET block_video_urls = '{}',
        final_video_url = CASE
          WHEN final_video_url ~ '/scene_[0-9]+_[^/]+\.mp4' THEN NULL
          ELSE final_video_url
        END
    WHERE id = room_record.id;

    UPDATE public.story_turns
    SET clip_video_url = NULL,
        shot_1_video_url = NULL,
        shot_2_video_url = NULL
    WHERE room_id = room_record.id;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_videos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_videos() TO service_role, postgres;
