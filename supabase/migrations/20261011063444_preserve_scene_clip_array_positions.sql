-- Preserve zero-based scene positions when writing to PostgreSQL's 1-based array.
-- Assigning element 3 on an empty array can create a one-element array whose
-- lower bound is 3; PostgREST then serializes that as a one-item JSON array,
-- which the client mistakes for Scene 1.
CREATE OR REPLACE FUNCTION public.save_generated_movie_scene(
  p_room_id uuid, p_movie_id text, p_scene_index int, p_scene jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_max_index int;
  v_blocks text[];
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

  -- story_rooms stores only its primary movie's clips. Build a canonical,
  -- lower-bound-1 array by scene index and retain clips from both the turn
  -- rows and the current array before replacing the requested scene slot.
  IF p_movie_id = p_room_id::text THEN
    SELECT GREATEST(
      p_scene_index,
      coalesce(array_upper(block_video_urls, 1), 0),
      coalesce((
        SELECT max(turn_index) FROM public.story_turns WHERE room_id = p_room_id
      ), 0)
    )
    INTO v_max_index
    FROM public.story_rooms
    WHERE id = p_room_id;

    SELECT coalesce(array_agg(
      CASE
        WHEN g.scene_index = p_scene_index THEN p_scene ->> 'clip_video_url'
        ELSE coalesce(
          turns.clip_video_url,
          CASE
            WHEN g.scene_index BETWEEN coalesce(array_lower(rooms.block_video_urls, 1), 0)
              AND coalesce(array_upper(rooms.block_video_urls, 1), -1)
            THEN rooms.block_video_urls[g.scene_index]
          END
        )
      END
      ORDER BY g.scene_index
    ), '{}'::text[])
    INTO v_blocks
    FROM public.story_rooms AS rooms
    CROSS JOIN pg_catalog.generate_series(1, v_max_index) AS g(scene_index)
    LEFT JOIN public.story_turns AS turns
      ON turns.room_id = p_room_id AND turns.turn_index = g.scene_index
    WHERE rooms.id = p_room_id;

    UPDATE public.story_rooms
      SET block_video_urls = v_blocks
      WHERE id = p_room_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.save_generated_movie_scene(uuid,text,int,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_generated_movie_scene(uuid,text,int,jsonb)
  TO service_role;
