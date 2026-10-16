-- Restore user-controlled blocking as a persistent relationship. Rows from the
-- retired implementation remain as history but are inactive by default.
ALTER TABLE public.user_blocks
  ADD COLUMN is_active boolean NOT NULL DEFAULT false;

CREATE INDEX user_blocks_active_blocker_idx
  ON public.user_blocks (blocker_id, blocked_id)
  WHERE is_active;
CREATE INDEX user_blocks_active_blocked_idx
  ON public.user_blocks (blocked_id, blocker_id)
  WHERE is_active;

CREATE FUNCTION moderation_private.lock_block_user(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User is required';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('directmemoir:block-user:' || p_user_id::text, 0)
  );
END;
$$;

CREATE FUNCTION moderation_private.users_blocked(p_user_id uuid, p_other_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id IS NOT NULL
    AND p_other_user_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.user_blocks AS block
      WHERE block.is_active
        AND (
          (block.blocker_id = p_user_id AND block.blocked_id = p_other_user_id)
          OR (block.blocker_id = p_other_user_id AND block.blocked_id = p_user_id)
        )
    );
$$;

REVOKE ALL ON FUNCTION moderation_private.lock_block_user(uuid),
  moderation_private.users_blocked(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.users_blocked(uuid, uuid)
  TO authenticated;

CREATE POLICY "Personal blocks hide each other's profiles"
  ON public.profiles AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING (NOT moderation_private.users_blocked((SELECT auth.uid()), id));

-- A block prevents the pair from accessing a crew together. The blocking RPC
-- removes the blocked account from shared crews before activating this rule.
CREATE OR REPLACE FUNCTION moderation_private.room_available(p_room_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM moderation_private.suspended_users WHERE user_id = p_user_id
    )
    AND NOT EXISTS (
      SELECT 1 FROM moderation_private.media_removals WHERE room_id = p_room_id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.user_blocks AS block
      WHERE block.is_active
        AND (
          (block.blocker_id = p_user_id AND block.blocked_id IN (
            SELECT member.user_id FROM public.room_members AS member WHERE member.room_id = p_room_id
            UNION
            SELECT room.created_by FROM public.story_rooms AS room WHERE room.id = p_room_id
          ))
          OR (block.blocked_id = p_user_id AND block.blocker_id IN (
            SELECT member.user_id FROM public.room_members AS member WHERE member.room_id = p_room_id
            UNION
            SELECT room.created_by FROM public.story_rooms AS room WHERE room.id = p_room_id
          ))
        )
    );
$$;

-- Serialize all membership additions with blocking, using a consistent
-- user-lock-then-room-lock order.
CREATE OR REPLACE FUNCTION public.enforce_room_member_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member_count integer;
BEGIN
  PERFORM moderation_private.lock_block_user(NEW.user_id);
  PERFORM 1 FROM public.story_rooms WHERE id = NEW.room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = NEW.room_id AND user_id = NEW.user_id
  ) THEN
    RETURN NEW;
  END IF;

  IF NOT moderation_private.room_available(NEW.room_id, NEW.user_id) THEN
    RAISE EXCEPTION 'This crew is unavailable because of a block or moderation restriction';
  END IF;

  SELECT count(*) INTO v_member_count
  FROM public.room_members WHERE room_id = NEW.room_id;
  IF v_member_count >= 4 THEN
    RAISE EXCEPTION 'crew_limit_reached: This room has reached the maximum limit of 4 crew members.';
  END IF;
  RETURN NEW;
END;
$$;

-- Keep invite-code lookup and join approval behavior while taking the user lock
-- before the room lock so a blocked account cannot race a block operation.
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

  PERFORM moderation_private.lock_block_user(v_user);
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

CREATE OR REPLACE FUNCTION moderation_private.review_crew_join(
  p_room_id uuid,
  p_user_id uuid,
  p_approve boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room public.story_rooms%ROWTYPE;
  v_status text;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  PERFORM moderation_private.lock_block_user(p_user_id);
  SELECT * INTO v_room FROM public.story_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
  IF NOT moderation_private.room_available(p_room_id, auth.uid()) OR NOT (
    v_room.created_by = auth.uid() OR EXISTS (
      SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = auth.uid()
    )
  ) THEN
    RAISE EXCEPTION 'Crew membership required';
  END IF;

  SELECT status INTO v_status
  FROM moderation_private.crew_join_requests
  WHERE room_id = p_room_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_status <> 'pending' THEN
    RAISE EXCEPTION 'This request has already been reviewed';
  END IF;
  IF p_approve IS NULL THEN RAISE EXCEPTION 'Choose approve or reject'; END IF;
  IF p_approve AND NOT moderation_private.room_available(p_room_id, p_user_id) THEN
    RAISE EXCEPTION 'This account cannot join this crew';
  END IF;

  UPDATE moderation_private.crew_join_requests
  SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
      reviewed_by = auth.uid(), reviewed_at = now()
  WHERE room_id = p_room_id AND user_id = p_user_id;
  IF p_approve THEN
    INSERT INTO public.room_members(room_id, user_id) VALUES(p_room_id, p_user_id)
    ON CONFLICT DO NOTHING;
    IF v_room.status = 'lobby' AND NOT (p_user_id = ANY(coalesce(v_room.turn_order, '{}'::uuid[]))) THEN
      UPDATE public.story_rooms SET turn_order = array_append(coalesce(turn_order, '{}'::uuid[]), p_user_id)
      WHERE id = p_room_id;
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION moderation_private.kick_crew_member(
  p_room_id uuid,
  p_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_host uuid;
  v_code text;
  v_removed boolean;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION 'Choose another crew member to kick';
  END IF;

  SELECT created_by INTO v_host FROM public.story_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
  IF NOT (
    v_host = v_actor OR EXISTS (
      SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = v_actor
    )
  ) THEN RAISE EXCEPTION 'Crew membership required'; END IF;
  IF NOT moderation_private.room_available(p_room_id, v_actor)
    OR EXISTS (SELECT 1 FROM moderation_private.suspended_users WHERE user_id = v_actor) THEN
    RAISE EXCEPTION 'Crew moderation is unavailable to your account';
  END IF;
  IF NOT (
    v_host = p_user_id OR EXISTS (
      SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id
    )
  ) THEN RAISE EXCEPTION 'This person is no longer in the crew'; END IF;

  LOOP
    v_code := lower(substr(md5(gen_random_uuid()::text), 1, 8));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.story_rooms WHERE lower(invite_code) = v_code);
  END LOOP;
  UPDATE public.story_rooms
  SET created_by = CASE WHEN v_host = p_user_id THEN v_actor ELSE created_by END,
      turn_order = array_remove(turn_order, p_user_id),
      current_turn_user_id = CASE WHEN current_turn_user_id = p_user_id THEN v_actor ELSE current_turn_user_id END,
      invite_code = v_code
  WHERE id = p_room_id;

  DELETE FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  v_removed := FOUND;
  IF NOT v_removed AND v_host IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'This person is no longer in the crew';
  END IF;
  UPDATE moderation_private.crew_join_requests
  SET status = 'rejected', reviewed_by = v_actor, reviewed_at = now()
  WHERE room_id = p_room_id AND user_id = p_user_id AND status <> 'rejected';
END;
$$;

CREATE FUNCTION moderation_private.block_crew_member(
  p_room_id uuid,
  p_blocked_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_room_id uuid;
  v_shared_room_count integer := 0;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_room_id IS NULL OR p_blocked_user_id IS NULL OR p_blocked_user_id = v_actor THEN
    RETURN jsonb_build_object('success', false, 'error', 'invalid_user');
  END IF;

  IF v_actor < p_blocked_user_id THEN
    PERFORM moderation_private.lock_block_user(v_actor);
    PERFORM moderation_private.lock_block_user(p_blocked_user_id);
  ELSE
    PERFORM moderation_private.lock_block_user(p_blocked_user_id);
    PERFORM moderation_private.lock_block_user(v_actor);
  END IF;

  IF EXISTS (SELECT 1 FROM moderation_private.suspended_users WHERE user_id = v_actor) THEN
    RAISE EXCEPTION 'Crew moderation is unavailable to your account';
  END IF;

  PERFORM room.id
  FROM public.story_rooms AS room
  WHERE room.id = p_room_id
    AND (room.created_by = v_actor OR EXISTS (
      SELECT 1 FROM public.room_members AS member
      WHERE member.room_id = room.id AND member.user_id = v_actor
    ))
    AND (room.created_by = p_blocked_user_id OR EXISTS (
      SELECT 1 FROM public.room_members AS member
      WHERE member.room_id = room.id AND member.user_id = p_blocked_user_id
    ));
  IF NOT FOUND THEN RAISE EXCEPTION 'Both people must be in this crew to block them'; END IF;

  -- Lock all crews shared by this pair in a stable order. The kick and block
  -- changes commit together, and membership triggers revoke approval.
  PERFORM room.id
  FROM public.story_rooms AS room
  WHERE (room.created_by = v_actor OR EXISTS (
      SELECT 1 FROM public.room_members AS member
      WHERE member.room_id = room.id AND member.user_id = v_actor
    ))
    AND (room.created_by = p_blocked_user_id OR EXISTS (
      SELECT 1 FROM public.room_members AS member
      WHERE member.room_id = room.id AND member.user_id = p_blocked_user_id
    ))
  ORDER BY room.id
  FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1 FROM public.story_rooms AS room
    WHERE room.id = p_room_id
      AND (room.created_by = v_actor OR EXISTS (
        SELECT 1 FROM public.room_members AS member
        WHERE member.room_id = room.id AND member.user_id = v_actor
      ))
      AND (room.created_by = p_blocked_user_id OR EXISTS (
        SELECT 1 FROM public.room_members AS member
        WHERE member.room_id = room.id AND member.user_id = p_blocked_user_id
      ))
  ) THEN RAISE EXCEPTION 'This person is no longer in the crew'; END IF;

  FOR v_room_id IN
    SELECT room.id
    FROM public.story_rooms AS room
    WHERE (room.created_by = v_actor OR EXISTS (
        SELECT 1 FROM public.room_members AS member
        WHERE member.room_id = room.id AND member.user_id = v_actor
      ))
      AND (room.created_by = p_blocked_user_id OR EXISTS (
        SELECT 1 FROM public.room_members AS member
        WHERE member.room_id = room.id AND member.user_id = p_blocked_user_id
      ))
    ORDER BY room.id
  LOOP
    PERFORM moderation_private.kick_crew_member(v_room_id, p_blocked_user_id);
    v_shared_room_count := v_shared_room_count + 1;
  END LOOP;

  INSERT INTO public.user_blocks(blocker_id, blocked_id, is_active, created_at)
  VALUES(v_actor, p_blocked_user_id, true, now())
  ON CONFLICT (blocker_id, blocked_id) DO UPDATE
    SET is_active = true, created_at = now();

  RETURN jsonb_build_object('success', true, 'removed_from_crews', v_shared_room_count);
END;
$$;

CREATE OR REPLACE FUNCTION moderation_private.unblock_crew_member(p_blocked_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_blocked_user_id IS NULL OR p_blocked_user_id = v_actor THEN
    RETURN jsonb_build_object('success', false, 'error', 'invalid_user');
  END IF;
  IF v_actor < p_blocked_user_id THEN
    PERFORM moderation_private.lock_block_user(v_actor);
    PERFORM moderation_private.lock_block_user(p_blocked_user_id);
  ELSE
    PERFORM moderation_private.lock_block_user(p_blocked_user_id);
    PERFORM moderation_private.lock_block_user(v_actor);
  END IF;
  UPDATE public.user_blocks
  SET is_active = false
  WHERE blocker_id = v_actor AND blocked_id = p_blocked_user_id AND is_active;
  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.block_crew_member(p_room_id uuid, p_blocked_user_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT moderation_private.block_crew_member(p_room_id, p_blocked_user_id);
$$;

CREATE OR REPLACE FUNCTION public.unblock_crew_member(p_blocked_user_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT moderation_private.unblock_crew_member(p_blocked_user_id);
$$;

CREATE OR REPLACE FUNCTION public.get_crew_block_status(p_other_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'blocked_by_me', EXISTS (
      SELECT 1 FROM public.user_blocks
      WHERE blocker_id = auth.uid() AND blocked_id = p_other_user_id AND is_active
    ),
    'blocked_you', EXISTS (
      SELECT 1 FROM public.user_blocks
      WHERE blocker_id = p_other_user_id AND blocked_id = auth.uid() AND is_active
    )
  );
$$;

CREATE OR REPLACE FUNCTION moderation_private.list_blocks()
RETURNS TABLE(user_id uuid, username text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT block.blocked_id, coalesce(profile.username, 'Crew member')
  FROM public.user_blocks AS block
  LEFT JOIN public.profiles AS profile ON profile.id = block.blocked_id
  WHERE block.blocker_id = (SELECT auth.uid()) AND block.is_active
  ORDER BY block.created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.get_my_blocked_users()
RETURNS TABLE(user_id uuid, username text)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT * FROM moderation_private.list_blocks();
$$;

CREATE OR REPLACE FUNCTION moderation_private.list_hidden_crew_members(p_room_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH caller AS (
    SELECT (SELECT auth.uid()) AS user_id
  ),
  authorized_room AS (
    SELECT room.id
    FROM public.story_rooms AS room
    CROSS JOIN caller
    WHERE room.id = p_room_id
      AND caller.user_id IS NOT NULL
      AND moderation_private.room_available(room.id, caller.user_id)
      AND (room.created_by = caller.user_id OR EXISTS (
        SELECT 1 FROM public.room_members AS member
        WHERE member.room_id = room.id AND member.user_id = caller.user_id
      ))
  )
  SELECT DISTINCT report.target_user_id
  FROM public.content_reports AS report
  JOIN authorized_room AS room ON room.id = report.room_id
  WHERE report.target_type IN ('member', 'photo', 'scene')
    AND report.target_user_id IS NOT NULL
    AND report.status IN ('new', 'reviewing', 'actioned')
  UNION
  SELECT block.blocked_id
  FROM public.user_blocks AS block
  WHERE block.blocker_id = (SELECT auth.uid())
    AND block.is_active
    AND EXISTS (SELECT 1 FROM authorized_room);
$$;

CREATE OR REPLACE FUNCTION public.share_crew_credit(p_room_id uuid, p_recipient_id uuid)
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
  IF v_sender_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_room_id IS NULL OR p_recipient_id IS NULL OR p_recipient_id = v_sender_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'invalid_recipient');
  END IF;

  IF v_sender_id < p_recipient_id THEN
    PERFORM moderation_private.lock_block_user(v_sender_id);
    PERFORM moderation_private.lock_block_user(p_recipient_id);
  ELSE
    PERFORM moderation_private.lock_block_user(p_recipient_id);
    PERFORM moderation_private.lock_block_user(v_sender_id);
  END IF;

  SELECT created_by INTO v_room_creator_id
  FROM public.story_rooms WHERE id = p_room_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'room_not_found'); END IF;
  IF moderation_private.users_blocked(v_sender_id, p_recipient_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'blocked_relationship');
  END IF;
  IF v_room_creator_id IS DISTINCT FROM v_sender_id AND NOT EXISTS (
    SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = v_sender_id
  ) THEN
    RAISE EXCEPTION 'Sender must be a member of this crew';
  END IF;
  IF v_room_creator_id IS DISTINCT FROM p_recipient_id AND NOT EXISTS (
    SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = p_recipient_id
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'recipient_not_member');
  END IF;

  SELECT count(*) INTO v_profile_count
  FROM public.profiles WHERE id IN (v_sender_id, p_recipient_id);
  IF v_profile_count <> 2 THEN RETURN jsonb_build_object('success', false, 'error', 'profile_not_found'); END IF;
  PERFORM profile.id FROM public.profiles AS profile
  WHERE profile.id IN (v_sender_id, p_recipient_id)
  ORDER BY profile.id FOR UPDATE;
  GET DIAGNOSTICS v_locked_profile_count = ROW_COUNT;
  IF v_locked_profile_count <> 2 THEN RETURN jsonb_build_object('success', false, 'error', 'profile_not_found'); END IF;

  UPDATE public.profiles SET credits_balance = credits_balance - 1
  WHERE id = v_sender_id AND credits_balance > 0
  RETURNING credits_balance INTO v_sender_balance;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'insufficient_credits'); END IF;
  UPDATE public.profiles SET credits_balance = credits_balance + 1
  WHERE id = p_recipient_id RETURNING credits_balance INTO v_recipient_balance;

  RETURN jsonb_build_object(
    'success', true,
    'sender_balance', v_sender_balance,
    'recipient_balance', v_recipient_balance
  );
END;
$$;

REVOKE ALL ON FUNCTION moderation_private.block_crew_member(uuid, uuid),
  moderation_private.unblock_crew_member(uuid),
  moderation_private.list_blocks(),
  moderation_private.lock_block_user(uuid),
  moderation_private.users_blocked(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.block_crew_member(uuid, uuid),
  moderation_private.unblock_crew_member(uuid),
  moderation_private.list_blocks()
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.block_crew_member(uuid, uuid),
  public.unblock_crew_member(uuid),
  public.get_crew_block_status(uuid),
  public.get_my_blocked_users(),
  public.share_crew_credit(uuid, uuid)
  TO authenticated;
REVOKE ALL ON FUNCTION public.block_crew_member(uuid, uuid),
  public.unblock_crew_member(uuid),
  public.get_crew_block_status(uuid),
  public.get_my_blocked_users(),
  public.share_crew_credit(uuid, uuid)
  FROM PUBLIC, anon;
