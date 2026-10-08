ALTER TABLE public.story_rooms
  ADD COLUMN IF NOT EXISTS scene_claims jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(scene_claims) = 'object');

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

  v_existing := v_room.scene_claims -> v_key;
  IF v_existing IS NOT NULL AND v_existing ->> 'user_id' <> p_user_id::text THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', false,
      'error', 'scene_already_claimed',
      'claimed_by', coalesce(v_existing ->> 'username', 'crew member')
    );
  END IF;

  UPDATE public.story_rooms
  SET scene_claims = pg_catalog.jsonb_set(
        v_room.scene_claims,
        ARRAY[v_key],
        pg_catalog.jsonb_build_object(
          'user_id', p_user_id,
          'username', v_username,
          'reserved_at', pg_catalog.clock_timestamp()
        ),
        true
      ),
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

CREATE OR REPLACE FUNCTION public.release_scene_reservation(
  p_room_id uuid,
  p_movie_id text,
  p_scene_index int,
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room public.story_rooms%ROWTYPE;
  v_key text := p_movie_id || ':' || p_scene_index::text;
  v_existing jsonb;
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

  v_existing := v_room.scene_claims -> v_key;
  IF v_existing IS NULL OR v_existing ->> 'user_id' <> p_user_id::text THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'claim_not_owned');
  END IF;

  UPDATE public.story_rooms
  SET scene_claims = v_room.scene_claims - v_key,
      active_claim_scene_index = CASE WHEN active_claim_scene_index = p_scene_index
        AND active_claim_user_id = p_user_id THEN NULL ELSE active_claim_scene_index END,
      active_claim_user_id = CASE WHEN active_claim_scene_index = p_scene_index
        AND active_claim_user_id = p_user_id THEN NULL ELSE active_claim_user_id END,
      active_claim_username = CASE WHEN active_claim_scene_index = p_scene_index
        AND active_claim_user_id = p_user_id THEN NULL ELSE active_claim_username END,
      active_claim_expires_at = CASE WHEN active_claim_scene_index = p_scene_index
        AND active_claim_user_id = p_user_id THEN NULL ELSE active_claim_expires_at END
  WHERE id = p_room_id
  RETURNING * INTO v_room;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'scene_claims', v_room.scene_claims,
    'active_claim_scene_index', v_room.active_claim_scene_index,
    'active_claim_user_id', v_room.active_claim_user_id,
    'active_claim_username', v_room.active_claim_username,
    'active_claim_expires_at', v_room.active_claim_expires_at
  );
END;
$$;

-- The service role removes a scene's reservation after a successful render.
CREATE OR REPLACE FUNCTION public.release_scene_reservation_after_generation(
  p_room_id uuid,
  p_movie_id text,
  p_scene_index int
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key text := p_movie_id || ':' || p_scene_index::text;
  v_claim jsonb;
BEGIN
  SELECT scene_claims -> v_key INTO v_claim
  FROM public.story_rooms
  WHERE id = p_room_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.story_rooms
  SET scene_claims = scene_claims - v_key,
      active_claim_scene_index = CASE WHEN active_claim_scene_index = p_scene_index
        AND active_claim_user_id = (v_claim ->> 'user_id')::uuid THEN NULL ELSE active_claim_scene_index END,
      active_claim_user_id = CASE WHEN active_claim_scene_index = p_scene_index
        AND active_claim_user_id = (v_claim ->> 'user_id')::uuid THEN NULL ELSE active_claim_user_id END,
      active_claim_username = CASE WHEN active_claim_scene_index = p_scene_index
        AND active_claim_user_id = (v_claim ->> 'user_id')::uuid THEN NULL ELSE active_claim_username END,
      active_claim_expires_at = CASE WHEN active_claim_scene_index = p_scene_index
        AND active_claim_user_id = (v_claim ->> 'user_id')::uuid THEN NULL ELSE active_claim_expires_at END
  WHERE id = p_room_id AND v_claim IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_scene_for_movie(uuid, text, int, uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_scene_for_movie(uuid, text, int, uuid, text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.release_scene_reservation(uuid, text, int, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_scene_reservation(uuid, text, int, uuid)
  TO authenticated;
REVOKE ALL ON FUNCTION public.release_scene_reservation_after_generation(uuid, text, int)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_scene_reservation_after_generation(uuid, text, int)
  TO service_role;
