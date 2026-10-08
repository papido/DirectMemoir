-- Keep a room-wide Scene 1 reservation visible when an early reservation for
-- Scene 2 or later is converted to the per-movie scene_claims map.
CREATE OR REPLACE FUNCTION public.claim_scene_for_movie(
  p_room_id uuid,
  p_movie_id text,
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
  v_key text := p_movie_id || ':' || p_scene_index::text;
  v_legacy_key text;
  v_claims jsonb;
  v_existing jsonb;
  v_username text := coalesce(p_username, 'Director');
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
  IF NOT EXISTS (
    SELECT 1 FROM public.micro_scene_stories
    WHERE room_id = p_room_id AND movie_id = p_movie_id
  ) THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'movie_not_found');
  END IF;

  v_claims := coalesce(v_room.scene_claims, '{}'::jsonb);
  IF p_scene_index > 1
    AND v_room.active_claim_user_id IS NOT NULL
    AND v_room.active_claim_scene_index BETWEEN 1 AND p_scene_index - 1 THEN
    v_legacy_key := p_movie_id || ':' || v_room.active_claim_scene_index::text;
    IF v_claims -> v_legacy_key IS NULL THEN
      v_claims := pg_catalog.jsonb_set(
        v_claims,
        ARRAY[v_legacy_key],
        pg_catalog.jsonb_build_object(
          'user_id', v_room.active_claim_user_id,
          'username', coalesce(v_room.active_claim_username, 'Director'),
          'reserved_at', pg_catalog.clock_timestamp()
        ),
        true
      );
    END IF;
  END IF;

  v_existing := v_claims -> v_key;
  IF v_existing IS NOT NULL AND v_existing ->> 'user_id' <> p_user_id::text THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', false,
      'error', 'scene_already_claimed',
      'claimed_by', coalesce(v_existing ->> 'username', 'crew member')
    );
  END IF;

  v_claims := pg_catalog.jsonb_set(
    v_claims,
    ARRAY[v_key],
    pg_catalog.jsonb_build_object(
      'user_id', p_user_id,
      'username', v_username,
      'reserved_at', pg_catalog.clock_timestamp()
    ),
    true
  );
  UPDATE public.story_rooms
  SET scene_claims = v_claims,
      active_claim_scene_index = p_scene_index,
      active_claim_user_id = p_user_id,
      active_claim_username = v_username,
      active_claim_expires_at = NULL
  WHERE id = p_room_id
  RETURNING * INTO v_room;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'claimed_scene', p_scene_index,
    'claimed_by', v_username,
    'expires_at', NULL,
    'scene_claims', v_room.scene_claims
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_scene_for_movie(uuid, text, int, uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_scene_for_movie(uuid, text, int, uuid, text)
  TO authenticated;
