-- Track when a scene clip was generated. This is separate from turn creation,
-- because a turn can exist before its video has finished rendering.
ALTER TABLE public.story_turns
  ADD COLUMN IF NOT EXISTS generated_at timestamptz DEFAULT NULL;

UPDATE public.story_turns AS turn
SET generated_at = room.last_scene_rendered_at
FROM public.story_rooms AS room
WHERE turn.room_id = room.id
  AND turn.clip_video_url IS NOT NULL
  AND turn.generated_at IS NULL
  AND room.last_scene_rendered_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS story_rooms_video_cleanup_idx
  ON public.story_rooms (project_type, last_scene_rendered_at)
  WHERE last_scene_rendered_at IS NOT NULL;

-- Friends Highlights clips expire 14 days after their latest generation.
-- Micro-Scene source clips expire after 7 days, whether stitched or unstitched.
-- A Micro-Scene master cut remains untouched.
CREATE OR REPLACE FUNCTION public.cleanup_expired_videos()
RETURNS TABLE (
  purged_room_id uuid,
  purged_storage_path text,
  purge_reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  room_record RECORD;
  storage_record RECORD;
BEGIN
  FOR room_record IN
    SELECT id
    FROM public.story_rooms
    WHERE project_type = 'friends_highlights'
      AND video_expired IS NOT TRUE
      AND last_scene_rendered_at IS NOT NULL
      AND last_scene_rendered_at < (now() - interval '14 days')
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
      purge_reason := 'friends_highlights_14_days_after_generation';
      RETURN NEXT;
    END LOOP;

    UPDATE public.story_rooms
    SET video_expired = true,
        final_video_url = NULL,
        master_video_url = NULL,
        block_video_urls = '{}',
        last_scene_rendered_at = NULL
    WHERE id = room_record.id;

    UPDATE public.story_turns
    SET clip_video_url = NULL,
        shot_1_video_url = NULL,
        shot_2_video_url = NULL
    WHERE room_id = room_record.id;
  END LOOP;

  FOR room_record IN
    SELECT id
    FROM public.story_rooms
    WHERE project_type = 'micro_scene'
      AND last_scene_rendered_at IS NOT NULL
      AND last_scene_rendered_at < (now() - interval '7 days')
      AND block_video_urls IS NOT NULL
      AND array_length(block_video_urls, 1) > 0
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
      purge_reason := 'micro_scene_7_days_after_generation';
      RETURN NEXT;
    END LOOP;

    UPDATE public.story_rooms
    SET block_video_urls = '{}',
        last_scene_rendered_at = NULL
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
