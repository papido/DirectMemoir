-- A movie's director rotation is created in the same transaction as its story.
-- The movie creator takes Scene 1; the other current crew members follow in
-- join order, rotating again when there are fewer than four people.
ALTER TABLE public.micro_scene_stories
  ADD COLUMN IF NOT EXISTS created_by uuid;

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
    IF v_claims ? v_key THEN
      CONTINUE;
    END IF;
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

CREATE TRIGGER auto_reserve_movie_scenes_after_insert
AFTER INSERT ON public.micro_scene_stories
FOR EACH ROW
EXECUTE FUNCTION public.auto_reserve_movie_scenes_on_insert();

-- Movie IDs can be reused (the first movie uses its room ID). Remove their
-- reservations when the movie is deleted so the next movie starts cleanly.
CREATE OR REPLACE FUNCTION public.clear_movie_scene_reservations_on_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_scene int;
  v_claims jsonb;
BEGIN
  SELECT scene_claims INTO v_claims
  FROM public.story_rooms
  WHERE id = OLD.room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN OLD;
  END IF;
  FOR v_scene IN 1..6 LOOP
    v_claims := v_claims - (OLD.movie_id || ':' || v_scene::text);
  END LOOP;
  UPDATE public.story_rooms
  SET scene_claims = v_claims
  WHERE id = OLD.room_id;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_movie_scene_reservations_on_delete()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER clear_movie_scene_reservations_after_delete
AFTER DELETE ON public.micro_scene_stories
FOR EACH ROW
EXECUTE FUNCTION public.clear_movie_scene_reservations_on_delete();

-- With no manual release button, a departing member must not leave their
-- unfinished scenes permanently reserved. Rotate just their claims among
-- the crew who remain.
CREATE OR REPLACE FUNCTION public.reassign_departed_member_scene_reservations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claims jsonb;
  v_directors uuid[];
  v_key text;
  v_claim jsonb;
  v_director uuid;
  v_username text;
  v_index int := 0;
BEGIN
  SELECT scene_claims INTO v_claims
  FROM public.story_rooms
  WHERE id = OLD.room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN OLD;
  END IF;
  v_directors := ARRAY(
    SELECT member.user_id
    FROM public.room_members AS member
    WHERE member.room_id = OLD.room_id
    ORDER BY member.joined_at, member.user_id
  );
  FOR v_key, v_claim IN SELECT key, value FROM pg_catalog.jsonb_each(v_claims) LOOP
    IF v_claim ->> 'user_id' IS DISTINCT FROM OLD.user_id::text THEN
      CONTINUE;
    END IF;
    IF array_length(v_directors, 1) IS NULL THEN
      v_claims := v_claims - v_key;
      CONTINUE;
    END IF;
    v_index := v_index + 1;
    v_director := v_directors[((v_index - 1) % array_length(v_directors, 1)) + 1];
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
  UPDATE public.story_rooms SET scene_claims = v_claims WHERE id = OLD.room_id;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.reassign_departed_member_scene_reservations()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER reassign_departed_member_scene_reservations_after_delete
AFTER DELETE ON public.room_members
FOR EACH ROW
EXECUTE FUNCTION public.reassign_departed_member_scene_reservations();
