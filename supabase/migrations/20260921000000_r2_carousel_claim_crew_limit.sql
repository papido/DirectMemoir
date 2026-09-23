-- ==============================================================================
-- Migration: Cloudflare R2 Lifecycle, Carousel Scene Claiming & 6-Person Crew Limit
-- ==============================================================================

-- 1. Add claim columns and timestamp tracking to public.story_rooms
ALTER TABLE public.story_rooms
  ADD COLUMN IF NOT EXISTS active_claim_scene_index int DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS active_claim_user_id uuid DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS active_claim_username text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS active_claim_expires_at timestamptz DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS final_stitch_at timestamptz DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS last_scene_rendered_at timestamptz DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS master_watermarked_url text DEFAULT NULL;

-- 2. Add watermarked clip column to public.story_turns
ALTER TABLE public.story_turns
  ADD COLUMN IF NOT EXISTS watermarked_clip_url text DEFAULT NULL;

-- 3. Atomic RPC to claim director's chair for a scene in the carousel
CREATE OR REPLACE FUNCTION public.claim_scene(
  p_room_id uuid,
  p_scene_index int,
  p_user_id uuid,
  p_username text DEFAULT NULL
)
RETURNS jsonb AS $$
DECLARE
  v_room public.story_rooms%ROWTYPE;
BEGIN
  -- Lock the room row to prevent race conditions
  SELECT * INTO v_room FROM public.story_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'room_not_found');
  END IF;

  -- Check if another user holds an active, unexpired claim for this scene
  IF v_room.active_claim_user_id IS NOT NULL 
     AND v_room.active_claim_user_id != p_user_id 
     AND v_room.active_claim_expires_at > now() 
     AND coalesce(v_room.active_claim_scene_index, 0) = p_scene_index THEN
    RETURN jsonb_build_object(
      'success', false, 
      'error', 'scene_already_claimed', 
      'claimed_by', v_room.active_claim_username,
      'expires_at', v_room.active_claim_expires_at
    );
  END IF;

  -- Grant exclusive claim for 15 minutes
  UPDATE public.story_rooms
  SET
    active_claim_scene_index = p_scene_index,
    active_claim_user_id = p_user_id,
    active_claim_username = coalesce(p_username, 'Director'),
    active_claim_expires_at = now() + interval '15 minutes'
  WHERE id = p_room_id;

  RETURN jsonb_build_object(
    'success', true,
    'claimed_scene', p_scene_index,
    'claimed_by', coalesce(p_username, 'Director'),
    'expires_at', now() + interval '15 minutes'
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.claim_scene(uuid, int, uuid, text) TO authenticated, anon, service_role;

-- 4. Atomic RPC to release director's chair claim
CREATE OR REPLACE FUNCTION public.release_scene_claim(
  p_room_id uuid,
  p_user_id uuid
)
RETURNS jsonb AS $$
BEGIN
  UPDATE public.story_rooms
  SET
    active_claim_scene_index = NULL,
    active_claim_user_id = NULL,
    active_claim_username = NULL,
    active_claim_expires_at = NULL
  WHERE id = p_room_id 
    AND (active_claim_user_id = p_user_id OR active_claim_expires_at <= now() OR active_claim_user_id IS NULL);

  RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.release_scene_claim(uuid, uuid) TO authenticated, anon, service_role;

-- 5. Enhanced join_room_v2 with strict 6-Person Crew Limit
CREATE OR REPLACE FUNCTION public.join_room_v2(
  p_code text,
  p_user_id uuid,
  p_username text DEFAULT NULL,
  p_avatar_url text DEFAULT NULL
)
RETURNS jsonb AS $func$
DECLARE
  v_room public.story_rooms%ROWTYPE;
  v_effective_user_id uuid := coalesce(auth.uid(), p_user_id);
  v_member_count int;
  v_already_member boolean;
BEGIN
  IF v_effective_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required';
  END IF;

  -- Find room by full UUID, prefix code, or legacy code
  SELECT * INTO v_room FROM public.story_rooms
  WHERE id::text ILIKE (lower(trim(p_code)) || '%')
     OR (legacy_code IS NOT NULL AND (lower(legacy_code) = lower(trim(p_code)) OR lower(legacy_code) ILIKE (lower(trim(p_code)) || '%')))
  ORDER BY created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  -- Check if user is already a member of this room
  SELECT EXISTS(
    SELECT 1 FROM public.room_members
    WHERE room_id = v_room.id AND user_id = v_effective_user_id
  ) INTO v_already_member;

  -- If not already a member, enforce strict 6-member limit
  IF NOT v_already_member THEN
    SELECT count(*) INTO v_member_count
    FROM public.room_members
    WHERE room_id = v_room.id;

    IF v_member_count >= 6 THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'crew_limit_reached',
        'message', 'This room has reached the maximum limit of 6 crew members.'
      );
    END IF;
  END IF;

  -- Ensure user profile exists
  INSERT INTO public.profiles (id, username, avatar_url)
  VALUES (
    v_effective_user_id,
    coalesce(p_username, 'Director_' || substring(v_effective_user_id::text from 1 for 6)),
    coalesce(p_avatar_url, 'https://api.dicebear.com/7.x/bottts/png?seed=' || v_effective_user_id::text)
  )
  ON CONFLICT (id) DO UPDATE SET
    username = coalesce(excluded.username, public.profiles.username),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

  -- Add to room_members
  INSERT INTO public.room_members (room_id, user_id)
  VALUES (v_room.id, v_effective_user_id)
  ON CONFLICT (room_id, user_id) DO NOTHING;

  -- If room is in lobby and user not in turn order, add to turn_order
  IF v_room.status = 'lobby' AND NOT (v_effective_user_id = ANY(v_room.turn_order)) THEN
    UPDATE public.story_rooms
    SET turn_order = array_append(turn_order, v_effective_user_id)
    WHERE id = v_room.id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'room_id', v_room.id,
    'room', row_to_json(v_room)
  );
END;
$func$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.join_room_v2(text, uuid, text, text) TO authenticated, anon, service_role;

-- 6. Updated Lifecycle Cleanup Function:
-- - Micro-Scene final stitch cut: PERMANENT (never deleted)
-- - Friends Highlights master cut: DELETED AFTER 14 DAYS
-- - Scenes 1, 2, 3: DELETED 7 DAYS after final stitch generated OR 3 DAYS after abandonment
-- The previous function returned two columns. PostgreSQL requires recreation
-- to add purge_reason to its result. No CASCADE: unexpected dependencies abort.
DROP FUNCTION IF EXISTS public.cleanup_expired_videos();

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
  r RECORD;
  storage_record RECORD;
BEGIN
  -- ---------------------------------------------------------------------------
  -- RULE 1: Friends Highlights Master Cut deleted after 14 days
  -- ---------------------------------------------------------------------------
  FOR r IN
    SELECT id, title
    FROM public.story_rooms
    WHERE project_type = 'friends_highlights'
      AND status = 'completed'
      AND video_expired = false
      AND video_expires_at < now()
  LOOP
    -- Purge friends highlight files under rooms/{room_id}/
    FOR storage_record IN
      SELECT name
      FROM storage.objects
      WHERE bucket_id = 'story-media'
        AND name LIKE 'rooms/' || r.id || '/%'
    LOOP
      DELETE FROM storage.objects
      WHERE bucket_id = 'story-media'
        AND name = storage_record.name;

      purged_room_id := r.id;
      purged_storage_path := storage_record.name;
      purge_reason := 'friends_highlights_14_day_expiry';
      RETURN NEXT;
    END LOOP;

    -- Mark room as expired
    UPDATE public.story_rooms
    SET 
      video_expired = true,
      final_video_url = NULL,
      master_video_url = NULL
    WHERE id = r.id;
  END LOOP;

  -- ---------------------------------------------------------------------------
  -- RULE 2: Delete scenes 1, 2, 3 after 7 days since final stitch generated
  -- (Leaves final_video_url and master_video_url completely untouched!)
  -- ---------------------------------------------------------------------------
  FOR r IN
    SELECT id, title, final_stitch_at
    FROM public.story_rooms
    WHERE status = 'completed'
      AND final_stitch_at IS NOT NULL
      AND final_stitch_at < (now() - interval '7 days')
      AND block_video_urls IS NOT NULL
      AND array_length(block_video_urls, 1) > 0
  LOOP
    -- Purge scene clips under rooms/{room_id}/movies/*/scene_*
    FOR storage_record IN
      SELECT name
      FROM storage.objects
      WHERE bucket_id = 'story-media'
        AND name LIKE 'rooms/' || r.id || '/%scene_%'
    LOOP
      DELETE FROM storage.objects
      WHERE bucket_id = 'story-media'
        AND name = storage_record.name;

      purged_room_id := r.id;
      purged_storage_path := storage_record.name;
      purge_reason := 'scenes_7_days_post_stitch';
      RETURN NEXT;
    END LOOP;

    -- Clear intermediate block clips and turn clip URLs
    UPDATE public.story_rooms
    SET block_video_urls = '{}'
    WHERE id = r.id;

    UPDATE public.story_turns
    SET clip_video_url = NULL, shot_1_video_url = NULL, shot_2_video_url = NULL
    WHERE room_id = r.id;
  END LOOP;

  -- ---------------------------------------------------------------------------
  -- RULE 3: Delete scenes 1, 2, 3 after 3 days if next user doesn't render next scene
  -- ---------------------------------------------------------------------------
  FOR r IN
    SELECT id, title
    FROM public.story_rooms
    WHERE status IN ('in_progress', 'generating_media')
      AND coalesce(last_scene_rendered_at, created_at) < (now() - interval '3 days')
  LOOP
    -- Purge incomplete scenes from storage
    FOR storage_record IN
      SELECT name
      FROM storage.objects
      WHERE bucket_id = 'story-media'
        AND name LIKE 'rooms/' || r.id || '/%scene_%'
    LOOP
      DELETE FROM storage.objects
      WHERE bucket_id = 'story-media'
        AND name = storage_record.name;

      purged_room_id := r.id;
      purged_storage_path := storage_record.name;
      purge_reason := 'scenes_3_days_abandoned';
      RETURN NEXT;
    END LOOP;

    -- Reset block URLs and turns for abandoned scenes
    UPDATE public.story_rooms
    SET 
      block_video_urls = '{}',
      status = 'lobby'
    WHERE id = r.id;

    UPDATE public.story_turns
    SET clip_video_url = NULL, shot_1_video_url = NULL, shot_2_video_url = NULL
    WHERE room_id = r.id;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_videos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_videos() TO service_role, postgres;
