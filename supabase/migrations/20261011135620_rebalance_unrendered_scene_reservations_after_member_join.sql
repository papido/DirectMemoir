-- Reassign every unfinished scene from the current member roster when someone joins.
-- A claim stays pinned only while that scene has an active generation job.
-- Use crew join order for the rotation, regardless of who created the movie.
CREATE OR REPLACE FUNCTION moderation_private.movie_directors(p_room_id uuid, p_creator uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ARRAY(
    SELECT roster.user_id
    FROM (
      SELECT room.created_by AS user_id, '-infinity'::timestamptz AS joined_at
      FROM public.story_rooms AS room
      WHERE room.id = p_room_id
      UNION ALL
      SELECT member.user_id, member.joined_at
      FROM public.room_members AS member
      WHERE member.room_id = p_room_id
        AND member.user_id IS DISTINCT FROM (
          SELECT room.created_by FROM public.story_rooms AS room WHERE room.id = p_room_id
        )
    ) AS roster
    ORDER BY roster.joined_at, roster.user_id
  );
$$;
REVOKE ALL ON FUNCTION moderation_private.movie_directors(uuid, uuid)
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
    IF pg_catalog.array_length(v_directors, 1) IS NULL THEN
      CONTINUE;
    END IF;

    FOR v_scene IN 1..CASE WHEN v_movie.project_type = 'friend_scene' THEN 4 ELSE coalesce(v_room.scene_count, 3) END LOOP
      v_key := v_movie.movie_id || ':' || v_scene::text;
      v_clip := v_movie.scene_clips -> v_scene::text;

      -- A rendered scene keeps its original director.
      IF nullif(v_clip ->> 'clip_video_url', '') IS NOT NULL THEN
        CONTINUE;
      END IF;

      v_claim := v_claims -> v_key;

      -- Keep only a scene that is actively rendering pinned. Claims opened for
      -- editing are reassigned so the complete roster gets a fair rotation.
      IF v_room.active_claim_scene_index = v_scene
        AND v_room.active_claim_user_id IS NOT NULL
        AND v_claim ->> 'user_id' = v_room.active_claim_user_id::text
        AND EXISTS (
          SELECT 1
          FROM public.generation_jobs AS job
          WHERE job.room_id = NEW.room_id
            AND job.user_id = v_room.active_claim_user_id
            AND job.status = 'reserved'
            AND job.created_at > pg_catalog.now() - interval '2 hours'
        ) THEN
        CONTINUE;
      END IF;

      v_director := v_directors[((v_scene - 1) % pg_catalog.array_length(v_directors, 1)) + 1];
      IF v_claim ->> 'user_id' IS NOT DISTINCT FROM v_director::text
        AND v_claim ->> 'username' IS NOT NULL THEN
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
