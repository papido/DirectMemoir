-- Rebalance unfinished movie scenes whenever a new crew member joins.
-- Completed scenes and the scene currently being directed keep their owners.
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

  v_directors := ARRAY(
    SELECT ordered_members.user_id
    FROM (
      SELECT v_room.created_by AS user_id, 0::bigint AS sort_order
      WHERE v_room.created_by IS NOT NULL
      UNION ALL
      SELECT member.user_id,
        pg_catalog.row_number() OVER (ORDER BY member.joined_at, member.user_id)
      FROM public.room_members AS member
      WHERE member.room_id = NEW.room_id
        AND member.user_id IS DISTINCT FROM v_room.created_by
    ) AS ordered_members
    ORDER BY ordered_members.sort_order
  );

  IF pg_catalog.array_length(v_directors, 1) IS NULL THEN
    RETURN NEW;
  END IF;

  v_claims := coalesce(v_room.scene_claims, '{}'::jsonb);

  FOR v_movie IN
    SELECT story.movie_id, story.scene_clips
    FROM public.micro_scene_stories AS story
    WHERE story.room_id = NEW.room_id
    ORDER BY story.movie_id
  LOOP
    FOR v_scene IN 1..4 LOOP
      v_key := v_movie.movie_id || ':' || v_scene::text;
      v_clip := v_movie.scene_clips -> v_scene::text;

      -- Never change the director of a scene that already has a video.
      IF nullif(v_clip ->> 'clip_video_url', '') IS NOT NULL THEN
        CONTINUE;
      END IF;

      v_claim := v_claims -> v_key;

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

REVOKE ALL ON FUNCTION public.rotate_scene_reservations_after_member_join()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER rotate_scene_reservations_after_member_join
AFTER INSERT ON public.room_members
FOR EACH ROW
EXECUTE FUNCTION public.rotate_scene_reservations_after_member_join();
