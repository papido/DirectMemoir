-- A current crew member may remove any other member, including the owner.
-- Lock the room first, matching join approval and other kick operations, so a
-- removed member cannot race another kick using stale membership.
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
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION 'Choose another crew member to kick';
  END IF;

  SELECT created_by INTO v_host
  FROM public.story_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = p_room_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION 'Crew membership required';
  END IF;
  IF NOT moderation_private.room_available(p_room_id, v_actor) OR EXISTS (
    SELECT 1 FROM moderation_private.suspended_users WHERE user_id = v_actor
  ) THEN
    RAISE EXCEPTION 'Crew moderation is unavailable to your account';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = p_room_id AND user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'This person is no longer in the crew';
  END IF;

  -- created_by also grants room-management permissions. Transfer that role
  -- before removing the owner; authored scene/movie records are not changed.
  UPDATE public.story_rooms
  SET created_by = CASE WHEN v_host = p_user_id THEN v_actor ELSE created_by END,
      turn_order = array_remove(turn_order, p_user_id),
      current_turn_user_id = CASE
        WHEN current_turn_user_id = p_user_id THEN v_actor
        ELSE current_turn_user_id
      END
  WHERE id = p_room_id;

  DELETE FROM public.room_members
  WHERE room_id = p_room_id AND user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This person is no longer in the crew';
  END IF;
  -- Existing membership-delete triggers revoke join approval and rotate
  -- unfinished scene reservations. Nothing deletes existing contributions.
END;
$$;

REVOKE ALL ON FUNCTION moderation_private.kick_crew_member(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.kick_crew_member(uuid, uuid)
  TO authenticated;
-- public.kick_crew_member remains the existing SECURITY INVOKER wrapper.
