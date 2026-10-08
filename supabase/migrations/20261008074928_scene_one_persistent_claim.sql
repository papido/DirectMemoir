-- Scene 1 reservations persist until released by a crew member. Later scenes
-- retain the existing 15-minute lease.
UPDATE public.story_rooms
SET active_claim_expires_at = NULL
WHERE active_claim_scene_index = 1
  AND active_claim_user_id IS NOT NULL;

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
  v_expires_at timestamptz;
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
    AND v_room.active_claim_user_id <> p_user_id
    AND (
      v_room.active_claim_scene_index = 1
      OR v_room.active_claim_expires_at > now()
    ) THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', false,
      'error', 'scene_already_claimed',
      'claimed_by', v_room.active_claim_username,
      'expires_at', v_room.active_claim_expires_at
    );
  END IF;

  v_expires_at := CASE
    WHEN p_scene_index = 1 THEN NULL
    ELSE now() + interval '15 minutes'
  END;
  UPDATE public.story_rooms
  SET active_claim_scene_index = p_scene_index,
      active_claim_user_id = p_user_id,
      active_claim_username = coalesce(p_username, 'Director'),
      active_claim_expires_at = v_expires_at
  WHERE id = p_room_id;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'claimed_scene', p_scene_index,
    'claimed_by', coalesce(p_username, 'Director'),
    'expires_at', v_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_scene(uuid, int, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_scene(uuid, int, uuid, text) TO authenticated;

-- Any authenticated room member may clear a persistent Scene 1 reservation.
-- Scene 2+ reservations can be cleared by their owner or after their lease ends.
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
  v_released boolean := false;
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

  IF v_room.active_claim_user_id IS NOT NULL AND (
    v_room.active_claim_user_id = p_user_id
    OR v_room.active_claim_scene_index = 1
    OR v_room.active_claim_expires_at <= now()
  ) THEN
    UPDATE public.story_rooms
    SET active_claim_scene_index = NULL,
        active_claim_user_id = NULL,
        active_claim_username = NULL,
        active_claim_expires_at = NULL
    WHERE id = p_room_id;
    v_released := true;
  END IF;

  RETURN pg_catalog.jsonb_build_object('success', v_released);
END;
$$;

REVOKE ALL ON FUNCTION public.release_scene_claim(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_scene_claim(uuid, uuid) TO authenticated;
