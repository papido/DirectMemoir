-- A block is directional in storage, but blocks joining/shared-credit actions
-- in either direction between the two accounts.
CREATE TABLE public.user_blocks (
  blocker_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_blocks_not_self CHECK (blocker_id <> blocked_id),
  CONSTRAINT user_blocks_pair_unique UNIQUE (blocker_id, blocked_id)
);

CREATE INDEX user_blocks_blocked_id_idx ON public.user_blocks (blocked_id);
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_blocks FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_crew_block_status(p_other_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_blocked_by_me boolean;
  v_blocked_you boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_other_user_id IS NULL OR p_other_user_id = v_user_id THEN
    RETURN pg_catalog.jsonb_build_object('blocked_by_me', false, 'blocked_you', false);
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_blocks
    WHERE blocker_id = v_user_id AND blocked_id = p_other_user_id
  ) INTO v_blocked_by_me;
  SELECT EXISTS (
    SELECT 1 FROM public.user_blocks
    WHERE blocker_id = p_other_user_id AND blocked_id = v_user_id
  ) INTO v_blocked_you;

  RETURN pg_catalog.jsonb_build_object(
    'blocked_by_me', v_blocked_by_me,
    'blocked_you', v_blocked_you
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.block_crew_member(
  p_room_id uuid,
  p_blocked_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_blocked_user_id IS NULL OR p_blocked_user_id = v_user_id THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'invalid_user');
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.story_rooms AS room
    WHERE room.id = p_room_id
      AND (room.created_by = v_user_id OR EXISTS (
        SELECT 1 FROM public.room_members AS member
        WHERE member.room_id = room.id AND member.user_id = v_user_id
      ))
      AND (room.created_by = p_blocked_user_id OR EXISTS (
        SELECT 1 FROM public.room_members AS member
        WHERE member.room_id = room.id AND member.user_id = p_blocked_user_id
      ))
  ) THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'room_member_required');
  END IF;

  INSERT INTO public.user_blocks (blocker_id, blocked_id)
  VALUES (v_user_id, p_blocked_user_id)
  ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

  RETURN pg_catalog.jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.unblock_crew_member(p_blocked_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_blocked_user_id IS NULL OR p_blocked_user_id = v_user_id THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'invalid_user');
  END IF;

  DELETE FROM public.user_blocks
  WHERE blocker_id = v_user_id AND blocked_id = p_blocked_user_id;

  RETURN pg_catalog.jsonb_build_object('success', true);
END;
$$;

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

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT member.user_id
      FROM public.room_members AS member
      WHERE member.room_id = NEW.room_id
      UNION
      SELECT room.created_by
      FROM public.story_rooms AS room
      WHERE room.id = NEW.room_id AND room.created_by IS NOT NULL
    ) AS existing_user
    JOIN public.user_blocks AS user_block
      ON (user_block.blocker_id = NEW.user_id AND user_block.blocked_id = existing_user.user_id)
      OR (user_block.blocker_id = existing_user.user_id AND user_block.blocked_id = NEW.user_id)
    WHERE existing_user.user_id <> NEW.user_id
  ) THEN
    RAISE EXCEPTION 'user_blocked: This room is unavailable because of a block between members.';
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
  v_effective_user_id uuid := auth.uid();
  v_member_count integer;
  v_already_member boolean;
BEGIN
  IF v_effective_user_id IS NULL OR p_user_id IS DISTINCT FROM v_effective_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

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

  IF NOT v_already_member AND EXISTS (
    SELECT 1
    FROM (
      SELECT member.user_id
      FROM public.room_members AS member
      WHERE member.room_id = v_room.id
      UNION
      SELECT v_room.created_by WHERE v_room.created_by IS NOT NULL
    ) AS existing_user
    JOIN public.user_blocks AS user_block
      ON (user_block.blocker_id = v_effective_user_id AND user_block.blocked_id = existing_user.user_id)
      OR (user_block.blocker_id = existing_user.user_id AND user_block.blocked_id = v_effective_user_id)
    WHERE existing_user.user_id <> v_effective_user_id
  ) THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', false,
      'error', 'user_blocked',
      'message', 'This room is unavailable because of a block between members.'
    );
  END IF;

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

CREATE OR REPLACE FUNCTION public.share_crew_credit(
  p_room_id uuid,
  p_recipient_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_sender_id uuid := auth.uid();
  v_room_creator_id uuid;
  v_profile_count integer;
  v_locked_profile_count integer;
  v_sender_balance integer;
  v_recipient_balance integer;
BEGIN
  IF v_sender_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_room_id IS NULL OR p_recipient_id IS NULL OR p_recipient_id = v_sender_id THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'invalid_recipient');
  END IF;

  SELECT created_by INTO v_room_creator_id
  FROM public.story_rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'room_not_found');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_blocks
    WHERE (blocker_id = v_sender_id AND blocked_id = p_recipient_id)
       OR (blocker_id = p_recipient_id AND blocked_id = v_sender_id)
  ) THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'blocked_relationship');
  END IF;

  IF v_room_creator_id IS DISTINCT FROM v_sender_id AND NOT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = p_room_id AND user_id = v_sender_id
  ) THEN
    RAISE EXCEPTION 'Sender must be a member of this crew';
  END IF;

  IF v_room_creator_id IS DISTINCT FROM p_recipient_id AND NOT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = p_room_id AND user_id = p_recipient_id
  ) THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'recipient_not_member');
  END IF;

  SELECT count(*) INTO v_profile_count
  FROM public.profiles WHERE id IN (v_sender_id, p_recipient_id);
  IF v_profile_count <> 2 THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'profile_not_found');
  END IF;

  PERFORM profile.id
  FROM public.profiles AS profile
  WHERE profile.id IN (v_sender_id, p_recipient_id)
  ORDER BY profile.id
  FOR UPDATE;
  GET DIAGNOSTICS v_locked_profile_count = ROW_COUNT;
  IF v_locked_profile_count <> 2 THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'profile_not_found');
  END IF;

  UPDATE public.profiles
  SET credits_balance = credits_balance - 1
  WHERE id = v_sender_id AND credits_balance > 0
  RETURNING credits_balance INTO v_sender_balance;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'insufficient_credits');
  END IF;

  UPDATE public.profiles
  SET credits_balance = credits_balance + 1
  WHERE id = p_recipient_id
  RETURNING credits_balance INTO v_recipient_balance;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'sender_balance', v_sender_balance,
    'recipient_balance', v_recipient_balance
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_crew_block_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_crew_block_status(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.block_crew_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.block_crew_member(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.unblock_crew_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unblock_crew_member(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.enforce_room_member_limit() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_room_v2(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_room_v2(text, uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.share_crew_credit(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.share_crew_credit(uuid, uuid) TO authenticated;
