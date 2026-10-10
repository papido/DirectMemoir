-- Rotate through the movie creator, host, then other members in join order.
CREATE FUNCTION moderation_private.movie_directors(p_room_id uuid, p_creator uuid)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ARRAY(
    SELECT roster.user_id FROM (
      SELECT room.created_by AS user_id, '-infinity'::timestamptz AS joined_at
      FROM public.story_rooms room WHERE room.id = p_room_id
      UNION ALL
      SELECT member.user_id, member.joined_at FROM public.room_members member
      JOIN public.story_rooms room ON room.id = member.room_id
      WHERE member.room_id = p_room_id AND member.user_id <> room.created_by
    ) roster
    ORDER BY (roster.user_id = p_creator) DESC, roster.joined_at, roster.user_id
  );
$$;
REVOKE ALL ON FUNCTION moderation_private.movie_directors(uuid,uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.auto_reserve_movie_scenes_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room public.story_rooms%ROWTYPE;
  v_directors uuid[];
  v_claims jsonb;
  v_scene int;
  v_key text;
  v_director uuid;
  v_username text;
BEGIN
  IF NEW.created_by IS NULL THEN
    RAISE EXCEPTION 'Movie creator required';
  END IF;

  SELECT * INTO v_room
  FROM public.story_rooms
  WHERE id = NEW.room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Crew room not found';
  END IF;
  IF v_room.created_by IS DISTINCT FROM NEW.created_by AND NOT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = NEW.room_id AND user_id = NEW.created_by
  ) THEN
    RAISE EXCEPTION 'Movie creator must be a crew member';
  END IF;

  v_directors := moderation_private.movie_directors(NEW.room_id, NEW.created_by);
  v_claims := coalesce(v_room.scene_claims, '{}'::jsonb);

  FOR v_scene IN 1..CASE WHEN NEW.project_type = 'friend_scene' THEN 4 ELSE coalesce(v_room.scene_count, 3) END LOOP
    v_key := NEW.movie_id || ':' || v_scene::text;
    v_director := v_directors[((v_scene - 1) % array_length(v_directors, 1)) + 1];
    SELECT coalesce(nullif(profile.username, ''), 'Director')
      INTO v_username
      FROM public.profiles AS profile
      WHERE profile.id = v_director;
    v_claims := pg_catalog.jsonb_set(
      v_claims,
      ARRAY[v_key],
      pg_catalog.jsonb_build_object(
        'user_id', v_director,
        'username', coalesce(v_username, 'Director'),
        'reserved_at', pg_catalog.clock_timestamp()
      ),
      true
    );
  END LOOP;

  UPDATE public.story_rooms
  SET scene_claims = v_claims
  WHERE id = NEW.room_id;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.auto_reserve_movie_scenes_on_insert()
  FROM PUBLIC, anon, authenticated;


CREATE OR REPLACE FUNCTION public.rotate_scene_reservations_after_member_join()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room public.story_rooms%ROWTYPE;
  v_directors uuid[];
  v_claims jsonb;
  v_movie record;
  v_scene int;
  v_key text;
  v_claim jsonb;
  v_clip jsonb;
  v_director uuid;
  v_username text;
  v_changed boolean := false;
BEGIN
  SELECT * INTO v_room
  FROM public.story_rooms
  WHERE id = NEW.room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  v_claims := coalesce(v_room.scene_claims, '{}'::jsonb);

  FOR v_movie IN
    SELECT story.movie_id, story.scene_clips, story.created_by, story.project_type
    FROM public.micro_scene_stories AS story
    WHERE story.room_id = NEW.room_id
    ORDER BY story.movie_id
  LOOP
    v_directors := moderation_private.movie_directors(NEW.room_id, v_movie.created_by);
    FOR v_scene IN 1..CASE WHEN v_movie.project_type = 'friend_scene' THEN 4 ELSE coalesce(v_room.scene_count, 3) END LOOP
      v_key := v_movie.movie_id || ':' || v_scene::text;
      v_clip := v_movie.scene_clips -> v_scene::text;

      -- Never change the director of a scene that already has a video.
      IF nullif(v_clip ->> 'clip_video_url', '') IS NOT NULL THEN
        CONTINUE;
      END IF;

      v_claim := v_claims -> v_key;

      -- An opened director session remains assigned even if another member joins.
      IF v_claim ->> 'claimed_at' IS NOT NULL THEN CONTINUE; END IF;

      -- Keep the reservation currently held in the room-level active claim.
      IF v_room.active_claim_scene_index = v_scene
        AND v_room.active_claim_user_id IS NOT NULL
        AND v_claim ->> 'user_id' = v_room.active_claim_user_id::text THEN
        CONTINUE;
      END IF;

      v_director := v_directors[((v_scene - 1) % pg_catalog.array_length(v_directors, 1)) + 1];
      IF v_claim ->> 'user_id' IS NOT DISTINCT FROM v_director::text THEN
        CONTINUE;
      END IF;

      SELECT coalesce(nullif(profile.username, ''), 'Director')
      INTO v_username
      FROM public.profiles AS profile
      WHERE profile.id = v_director;

      v_claims := pg_catalog.jsonb_set(
        v_claims,
        ARRAY[v_key],
        pg_catalog.jsonb_build_object(
          'user_id', v_director,
          'username', coalesce(v_username, 'Director'),
          'reserved_at', pg_catalog.clock_timestamp()
        ),
        true
      );
      v_changed := true;
    END LOOP;
  END LOOP;

  IF v_changed THEN
    UPDATE public.story_rooms
    SET scene_claims = v_claims
    WHERE id = NEW.room_id;
  END IF;

  RETURN NEW;
END;
$$;


-- Merge the completed scene atomically against the current database value.
CREATE FUNCTION public.save_generated_movie_scene(
  p_room_id uuid, p_movie_id text, p_scene_index int, p_scene jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_scene_index NOT BETWEEN 1 AND 6 OR p_scene_index IS NULL
    OR jsonb_typeof(p_scene) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid generated scene';
  END IF;
  UPDATE public.micro_scene_stories
    SET scene_clips = pg_catalog.jsonb_set(coalesce(scene_clips, '{}'::jsonb),
      ARRAY[p_scene_index::text], p_scene, true), updated_at = now()
    WHERE room_id = p_room_id AND movie_id = p_movie_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Movie not found'; END IF;
  UPDATE public.story_rooms
    SET block_video_urls[p_scene_index] = p_scene ->> 'clip_video_url'
    WHERE id = p_room_id AND p_movie_id = id::text;
END;
$$;
REVOKE ALL ON FUNCTION public.save_generated_movie_scene(uuid,text,int,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_generated_movie_scene(uuid,text,int,jsonb) TO service_role;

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
          'reserved_at', pg_catalog.clock_timestamp(),
          'claimed_at', pg_catalog.clock_timestamp()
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
      'reserved_at', pg_catalog.clock_timestamp(),
          'claimed_at', pg_catalog.clock_timestamp()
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
  SET active_claim_scene_index = CASE WHEN active_claim_scene_index = p_scene_index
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
