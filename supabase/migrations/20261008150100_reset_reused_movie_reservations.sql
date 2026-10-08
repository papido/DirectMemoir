-- A newly inserted movie must replace leftover claims for its reused ID.
-- Claims belonging to other movies remain intact.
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

  v_directors := ARRAY[NEW.created_by] || ARRAY(
    SELECT member.user_id
    FROM public.room_members AS member
    WHERE member.room_id = NEW.room_id
      AND member.user_id <> NEW.created_by
    ORDER BY member.joined_at, member.user_id
  );
  v_claims := coalesce(v_room.scene_claims, '{}'::jsonb);

  FOR v_scene IN 1..4 LOOP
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

-- Repair only reservations that predate their current movie. Recent claims,
-- completed clips and rooms with a live generation must retain their state.
DO $$
DECLARE
  v_movie record;
  v_claims jsonb;
  v_claim jsonb;
  v_directors uuid[];
  v_scene int;
  v_key text;
  v_director uuid;
  v_username text;
BEGIN
  FOR v_movie IN
    SELECT story.*, room.scene_claims
    FROM public.micro_scene_stories AS story
    JOIN public.story_rooms AS room ON room.id = story.room_id
    WHERE story.created_by IS NOT NULL
      AND (story.created_by = room.created_by OR EXISTS (
        SELECT 1 FROM public.room_members AS member
        WHERE member.room_id = room.id AND member.user_id = story.created_by
      ))
      AND NOT EXISTS (
        SELECT 1 FROM public.generation_jobs AS job
        WHERE job.room_id = room.id AND job.status = 'reserved'
      )
    ORDER BY story.room_id, story.movie_id
    FOR UPDATE OF room
  LOOP
    -- Reload in case another movie in this room was repaired in this loop.
    SELECT scene_claims INTO v_claims FROM public.story_rooms WHERE id = v_movie.room_id;
    v_directors := ARRAY[v_movie.created_by] || ARRAY(
      SELECT member.user_id FROM public.room_members AS member
      WHERE member.room_id = v_movie.room_id AND member.user_id <> v_movie.created_by
      ORDER BY member.joined_at, member.user_id
    );
    FOR v_scene IN 1..4 LOOP
      v_key := v_movie.movie_id || ':' || v_scene::text;
      v_claim := v_claims -> v_key;
      IF v_claim IS NULL OR v_claim ->> 'reserved_at' IS NULL THEN
        CONTINUE;
      END IF;
      IF (v_claim ->> 'reserved_at')::timestamptz >= v_movie.created_at THEN
        CONTINUE;
      END IF;
      IF nullif(v_movie.scene_clips -> v_scene::text ->> 'clip_video_url', '') IS NOT NULL THEN
        CONTINUE;
      END IF;
      v_director := v_directors[((v_scene - 1) % array_length(v_directors, 1)) + 1];
      SELECT coalesce(nullif(profile.username, ''), 'Director') INTO v_username
      FROM public.profiles AS profile WHERE profile.id = v_director;
      v_claims := pg_catalog.jsonb_set(v_claims, ARRAY[v_key], pg_catalog.jsonb_build_object(
        'user_id', v_director,
        'username', coalesce(v_username, 'Director'),
        'reserved_at', pg_catalog.clock_timestamp()
      ), true);
    END LOOP;
    IF v_claims IS DISTINCT FROM v_movie.scene_claims THEN
      UPDATE public.story_rooms SET scene_claims = v_claims WHERE id = v_movie.room_id;
    END IF;
  END LOOP;
END;
$$;
