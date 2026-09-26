-- Source scene clips expire seven days after the latest render. The stitched
-- master is stored independently and does not expire on this schedule.
UPDATE public.story_rooms
SET video_expires_at = last_scene_rendered_at + interval '7 days'
WHERE project_type IN ('friends_highlights', 'micro_scene')
  AND last_scene_rendered_at IS NOT NULL
  AND video_expires_at IS NULL;

CREATE INDEX IF NOT EXISTS story_rooms_scene_video_expiry_idx
  ON public.story_rooms (video_expires_at)
  WHERE video_expires_at IS NOT NULL;

-- Physical objects are deleted by cleanup-expired-videos through the R2 and
-- Supabase Storage APIs. This database function only removes stale application
-- references; deleting storage.objects directly can orphan the actual object.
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
  room_record record;
BEGIN
  FOR room_record IN
    SELECT id, project_type
    FROM public.story_rooms
    WHERE project_type IN ('friends_highlights', 'micro_scene')
      AND video_expires_at IS NOT NULL
      AND video_expires_at <= now()
      AND (
        cardinality(COALESCE(block_video_urls, '{}'::text[])) > 0
        OR final_video_url ~ '/scene_[0-9]+_[^/]+\.mp4'
      )
  LOOP
    UPDATE public.story_rooms
    SET block_video_urls = '{}',
        final_video_url = CASE
          WHEN final_video_url ~ '/scene_[0-9]+_[^/]+\.mp4' THEN NULL
          ELSE final_video_url
        END
    WHERE id = room_record.id;

    UPDATE public.story_turns
    SET clip_video_url = NULL,
        watermarked_clip_url = NULL,
        shot_1_video_url = NULL,
        shot_2_video_url = NULL
    WHERE room_id = room_record.id;

    purged_room_id := room_record.id;
    purged_storage_path := NULL;
    purge_reason := room_record.project_type || '_7_days_after_generation';
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_videos()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_videos()
  TO service_role, postgres;
