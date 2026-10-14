-- Give each crew a separate, rotatable invite code. Existing UUID-prefix codes
-- remain valid so links and invitations already sent to people keep working.
ALTER TABLE public.story_rooms
  ADD COLUMN invite_code text;

DO $$
DECLARE
  v_room_id uuid;
  v_code text;
BEGIN
  FOR v_room_id IN SELECT id FROM public.story_rooms LOOP
    LOOP
      v_code := lower(left(v_room_id::text, 8));
      IF EXISTS (
        SELECT 1 FROM public.story_rooms WHERE lower(invite_code) = v_code
      ) THEN
        v_code := lower(substr(md5(gen_random_uuid()::text), 1, 8));
      END IF;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.story_rooms WHERE lower(invite_code) = v_code
      );
    END LOOP;
    UPDATE public.story_rooms SET invite_code = v_code WHERE id = v_room_id;
  END LOOP;
END;
$$;

ALTER TABLE public.story_rooms
  ALTER COLUMN invite_code SET DEFAULT lower(substr(md5(gen_random_uuid()::text), 1, 8)),
  ALTER COLUMN invite_code SET NOT NULL;
CREATE UNIQUE INDEX story_rooms_invite_code_unique
  ON public.story_rooms (lower(invite_code));

CREATE FUNCTION moderation_private.refresh_crew_invite_code(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_host_id uuid;
  v_code text;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT created_by INTO v_host_id
  FROM public.story_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
  IF v_host_id IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'Only the host can refresh the room code';
  END IF;

  LOOP
    v_code := lower(substr(md5(gen_random_uuid()::text), 1, 8));
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.story_rooms WHERE lower(invite_code) = v_code
    );
  END LOOP;

  UPDATE public.story_rooms SET invite_code = v_code WHERE id = p_room_id;
  RETURN v_code;
END;
$$;

CREATE FUNCTION public.refresh_crew_invite_code(p_room_id uuid)
RETURNS text
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT moderation_private.refresh_crew_invite_code(p_room_id);
$$;

REVOKE ALL ON FUNCTION moderation_private.refresh_crew_invite_code(uuid),
  public.refresh_crew_invite_code(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.refresh_crew_invite_code(uuid),
  public.refresh_crew_invite_code(uuid) TO authenticated;

-- Resolve the new invite code first, while continuing to accept UUID prefixes
-- and legacy codes that may already have been shared.
CREATE OR REPLACE FUNCTION moderation_private.request_crew_join(
  p_code text,
  p_user_id uuid,
  p_username text,
  p_avatar_url text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room public.story_rooms%ROWTYPE;
  v_user uuid := auth.uid();
  v_count integer;
  v_code text := lower(trim(p_code));
BEGIN
  IF v_user IS NULL OR v_user IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_code IS NULL OR v_code !~ '^[a-zA-Z0-9_-]{6,64}$' THEN
    RAISE EXCEPTION 'Enter a valid crew code';
  END IF;

  SELECT * INTO v_room
  FROM public.story_rooms
  WHERE lower(invite_code) = v_code
     OR id::text = v_code
     OR lower(legacy_code) = v_code
  ORDER BY (lower(invite_code) = v_code) DESC, created_at DESC
  LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
  IF NOT moderation_private.room_available(v_room.id, v_user) THEN
    RAISE EXCEPTION 'This crew is unavailable to your account.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.room_members WHERE room_id = v_room.id AND user_id = v_user
  ) OR v_room.created_by = v_user THEN
    RETURN jsonb_build_object('success', true, 'room', to_jsonb(v_room));
  END IF;

  SELECT count(*) INTO v_count FROM public.room_members WHERE room_id = v_room.id;
  IF v_count >= 4 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'crew_limit_reached',
      'message', 'Room is full (Max 4 members)'
    );
  END IF;

  INSERT INTO public.profiles(id, username, avatar_url)
  VALUES(v_user, coalesce(p_username, 'Director'), p_avatar_url)
  ON CONFLICT(id) DO NOTHING;
  INSERT INTO moderation_private.crew_join_requests(room_id, user_id)
  VALUES(v_room.id, v_user)
  ON CONFLICT(room_id, user_id) DO UPDATE
    SET status = 'pending', requested_at = now(), reviewed_by = NULL, reviewed_at = NULL
    WHERE moderation_private.crew_join_requests.status <> 'pending';

  RETURN jsonb_build_object('success', false, 'pending', true, 'room_id', v_room.id);
END;
$$;
