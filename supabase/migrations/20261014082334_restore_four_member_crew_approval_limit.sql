-- Align the database membership trigger and approval requests with MAX_CREW_MEMBERS = 4.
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

  -- Allow ON CONFLICT upserts for existing members even when the room is full.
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

CREATE OR REPLACE FUNCTION moderation_private.request_crew_join(p_code text, p_user_id uuid, p_username text, p_avatar_url text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_room public.story_rooms%ROWTYPE; v_user uuid := auth.uid(); v_count integer;
BEGIN
  IF v_user IS NULL OR v_user IS DISTINCT FROM p_user_id THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  IF p_code IS NULL OR trim(p_code) !~ '^[a-zA-Z0-9_-]{6,64}$' THEN RAISE EXCEPTION 'Enter a valid crew code'; END IF;
  SELECT * INTO v_room FROM public.story_rooms
  WHERE left(id::text, length(trim(p_code))) = lower(trim(p_code))
    OR lower(legacy_code) = lower(trim(p_code))
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
  IF NOT moderation_private.room_available(v_room.id, v_user) THEN
    RAISE EXCEPTION 'This crew is unavailable to your account.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.room_members WHERE room_id = v_room.id AND user_id = v_user)
    OR v_room.created_by = v_user THEN
    RETURN jsonb_build_object('success', true, 'room', to_jsonb(v_room));
  END IF;
  SELECT count(*) INTO v_count FROM public.room_members WHERE room_id = v_room.id;
  IF v_count >= 4 THEN
    RETURN jsonb_build_object('success', false, 'error', 'crew_limit_reached', 'message', 'Room is full (Max 4 members)');
  END IF;
  INSERT INTO public.profiles(id, username, avatar_url)
    VALUES(v_user, coalesce(p_username, 'Director'), p_avatar_url) ON CONFLICT(id) DO NOTHING;
  INSERT INTO moderation_private.crew_join_requests(room_id, user_id)
    VALUES(v_room.id, v_user)
    ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'pending', requested_at = now(), reviewed_by = NULL, reviewed_at = NULL
    WHERE crew_join_requests.status <> 'pending';
  RETURN jsonb_build_object('success', false, 'pending', true, 'room_id', v_room.id);
END;
$$;

