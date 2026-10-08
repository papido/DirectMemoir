-- Make every active reservation permanent, including claims created under the
-- previous 15-minute lease policy.
UPDATE public.story_rooms
SET active_claim_expires_at = NULL
WHERE active_claim_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.claim_scene(
  p_room_id uuid,
  p_scene_index int,
  p_user_id uuid,
  p_username text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room public.story_rooms%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_scene_index IS NULL OR p_scene_index < 1 OR p_scene_index > 6 THEN
    RAISE EXCEPTION 'Invalid scene';
  END IF;

  SELECT * INTO v_room
  FROM public.story_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'room_not_found');
  END IF;
  IF v_room.created_by IS DISTINCT FROM p_user_id AND NOT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = p_room_id AND user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'Crew membership required';
  END IF;

  IF v_room.active_claim_user_id IS NOT NULL
    AND v_room.active_claim_user_id <> p_user_id THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', false,
      'error', 'scene_already_claimed',
      'claimed_by', v_room.active_claim_username,
      'expires_at', NULL
    );
  END IF;

  UPDATE public.story_rooms
  SET active_claim_scene_index = p_scene_index,
      active_claim_user_id = p_user_id,
      active_claim_username = coalesce(p_username, 'Director'),
      active_claim_expires_at = NULL
  WHERE id = p_room_id;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'claimed_scene', p_scene_index,
    'claimed_by', coalesce(p_username, 'Director'),
    'expires_at', NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_scene(uuid, int, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_scene(uuid, int, uuid, text) TO authenticated;

-- Only the member holding the room reservation can release it.
CREATE OR REPLACE FUNCTION public.release_scene_claim(
  p_room_id uuid,
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room public.story_rooms%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_room
  FROM public.story_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'room_not_found');
  END IF;
  IF v_room.created_by IS DISTINCT FROM p_user_id AND NOT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = p_room_id AND user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'Crew membership required';
  END IF;

  IF v_room.active_claim_user_id = p_user_id THEN
    UPDATE public.story_rooms
    SET active_claim_scene_index = NULL,
        active_claim_user_id = NULL,
        active_claim_username = NULL,
        active_claim_expires_at = NULL
    WHERE id = p_room_id;
    RETURN pg_catalog.jsonb_build_object('success', true);
  END IF;

  RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'claim_not_owned');
END;
$$;

REVOKE ALL ON FUNCTION public.release_scene_claim(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_scene_claim(uuid, uuid) TO authenticated;
