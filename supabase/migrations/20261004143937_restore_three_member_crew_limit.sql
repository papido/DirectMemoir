-- Restore the maximum of three room members for both RPC and direct inserts.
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

  IF v_member_count >= 3 THEN
    RAISE EXCEPTION 'crew_limit_reached: This room has reached the maximum limit of 3 crew members.';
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
    IF v_member_count >= 3 THEN
      RETURN pg_catalog.jsonb_build_object(
        'success', false,
        'error', 'crew_limit_reached',
        'message', 'This room has reached the maximum limit of 3 crew members.'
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
