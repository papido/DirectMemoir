-- Restore the maximum of four room members for both RPC and direct inserts.
-- Locking the story room row serializes concurrent membership additions.
CREATE OR REPLACE FUNCTION public.enforce_room_member_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member_count integer;
BEGIN
  PERFORM 1 FROM public.story_rooms WHERE id = NEW.room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  -- Upserting an existing member remains valid, even when the room is full.
  IF EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = NEW.room_id AND user_id = NEW.user_id
  ) THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO v_member_count
  FROM public.room_members
  WHERE room_id = NEW.room_id;

  IF v_member_count >= 4 THEN
    RAISE EXCEPTION 'crew_limit_reached: This room has reached the maximum limit of 4 crew members.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_room_member_limit_before_insert ON public.room_members;
CREATE TRIGGER enforce_room_member_limit_before_insert
BEFORE INSERT ON public.room_members
FOR EACH ROW EXECUTE FUNCTION public.enforce_room_member_limit();

CREATE OR REPLACE FUNCTION public.join_room_v2(
  p_code text,
  p_user_id uuid,
  p_username text DEFAULT NULL,
  p_avatar_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $func$
DECLARE
  v_room public.story_rooms%ROWTYPE;
  v_effective_user_id uuid := coalesce(auth.uid(), p_user_id);
  v_member_count integer;
  v_already_member boolean;
BEGIN
  IF v_effective_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required';
  END IF;
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  -- Serialize joins for this room before checking the current member count.
  SELECT * INTO v_room
  FROM public.story_rooms
  WHERE id::text ILIKE (lower(trim(p_code)) || '%')
     OR (legacy_code IS NOT NULL AND (
       lower(legacy_code) = lower(trim(p_code))
       OR lower(legacy_code) ILIKE (lower(trim(p_code)) || '%')
     ))
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = v_room.id AND user_id = v_effective_user_id
  ) INTO v_already_member;

  IF NOT v_already_member THEN
    SELECT count(*) INTO v_member_count
    FROM public.room_members WHERE room_id = v_room.id;
    IF v_member_count >= 4 THEN
      RETURN pg_catalog.jsonb_build_object(
        'success', false,
        'error', 'crew_limit_reached',
        'message', 'This room has reached the maximum limit of 4 crew members.'
      );
    END IF;
  END IF;

  INSERT INTO public.profiles (id, username, avatar_url)
  VALUES (
    v_effective_user_id,
    coalesce(p_username, 'Director_' || substring(v_effective_user_id::text from 1 for 6)),
    coalesce(p_avatar_url, 'https://api.dicebear.com/7.x/bottts/png?seed=' || v_effective_user_id::text)
  )
  ON CONFLICT (id) DO UPDATE SET
    username = coalesce(excluded.username, public.profiles.username),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

  INSERT INTO public.room_members (room_id, user_id)
  VALUES (v_room.id, v_effective_user_id)
  ON CONFLICT (room_id, user_id) DO NOTHING;

  IF v_room.status = 'lobby' AND NOT (v_effective_user_id = ANY(v_room.turn_order)) THEN
    UPDATE public.story_rooms
    SET turn_order = array_append(turn_order, v_effective_user_id)
    WHERE id = v_room.id;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'room_id', v_room.id,
    'room', pg_catalog.to_jsonb(v_room)
  );
END;
$func$;

REVOKE ALL ON FUNCTION public.join_room_v2(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_room_v2(text, uuid, text, text) TO authenticated;

-- Persist a format per movie so mixed-format crews recover it on every device.
ALTER TABLE public.micro_scene_stories
  ADD COLUMN project_type text NOT NULL DEFAULT 'micro_scene'
  CHECK (project_type IN ('micro_scene', 'friend_scene')),
  ADD COLUMN scene_clips jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(scene_clips) = 'object');

ALTER TABLE public.story_rooms DROP CONSTRAINT IF EXISTS story_rooms_project_type_check;
ALTER TABLE public.story_rooms ADD CONSTRAINT story_rooms_project_type_check
  CHECK (project_type IN ('micro_scene', 'friend_scene', 'friends_highlights'));

CREATE OR REPLACE FUNCTION public.require_micro_scene_for_new_rooms()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.project_type NOT IN ('micro_scene', 'friend_scene') THEN
      RAISE EXCEPTION 'Choose Micro-Scene or Friend-Scene' USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.project_type IS DISTINCT FROM NEW.project_type
    AND NEW.project_type NOT IN ('micro_scene', 'friend_scene') THEN
    RAISE EXCEPTION 'Choose Micro-Scene or Friend-Scene' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.require_micro_scene_for_new_rooms() FROM PUBLIC;

-- One active director lease per room. Claiming another card must not steal it.
CREATE OR REPLACE FUNCTION public.claim_scene(
  p_room_id uuid, p_scene_index int, p_user_id uuid, p_username text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_room public.story_rooms%ROWTYPE;
  v_expires_at timestamptz := now() + interval '15 minutes';
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_scene_index IS NULL OR p_scene_index < 1 OR p_scene_index > 6 THEN
    RAISE EXCEPTION 'Invalid scene';
  END IF;
  SELECT * INTO v_room FROM public.story_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'room_not_found');
  END IF;
  IF v_room.created_by IS DISTINCT FROM p_user_id AND NOT EXISTS (
    SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'Crew membership required';
  END IF;
  IF v_room.active_claim_user_id IS NOT NULL
    AND v_room.active_claim_user_id <> p_user_id
    AND v_room.active_claim_expires_at > now() THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'scene_already_claimed',
      'claimed_by', v_room.active_claim_username, 'expires_at', v_room.active_claim_expires_at);
  END IF;
  UPDATE public.story_rooms SET active_claim_scene_index = p_scene_index,
    active_claim_user_id = p_user_id, active_claim_username = coalesce(p_username, 'Director'),
    active_claim_expires_at = v_expires_at WHERE id = p_room_id;
  RETURN pg_catalog.jsonb_build_object('success', true, 'claimed_scene', p_scene_index,
    'claimed_by', coalesce(p_username, 'Director'), 'expires_at', v_expires_at);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_scene(uuid, int, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_scene(uuid, int, uuid, text) TO authenticated;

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
    WHERE project_type IN ('friends_highlights', 'micro_scene', 'friend_scene')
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

    UPDATE public.micro_scene_stories SET scene_clips = '{}'::jsonb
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
