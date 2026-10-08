-- Snapshot the scene count on each room. Three-scene rooms remain unchanged;
-- newly created Micro-Scene rooms can now persist four scenes.
ALTER TABLE public.story_rooms
  ADD COLUMN IF NOT EXISTS scene_count integer NOT NULL DEFAULT 3;

UPDATE public.story_rooms SET scene_count = 3 WHERE scene_count IS NULL;
ALTER TABLE public.story_rooms
  ALTER COLUMN scene_count SET DEFAULT 3,
  ALTER COLUMN scene_count SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.story_rooms'::regclass
      AND conname = 'story_rooms_scene_count_range'
  ) THEN
    ALTER TABLE public.story_rooms
      ADD CONSTRAINT story_rooms_scene_count_range CHECK (scene_count BETWEEN 1 AND 6);
  END IF;
END;
$$;

-- Complete the primary-room turn flow using its snapshotted scene count.
CREATE OR REPLACE FUNCTION public.advance_room_turn(
  p_room_id uuid,
  p_scene_text text,
  p_shot_1_subject text DEFAULT null,
  p_shot_1_camera text DEFAULT null,
  p_shot_1_action text DEFAULT null,
  p_shot_1_dialogue text DEFAULT null,
  p_shot_1_sound text DEFAULT null,
  p_shot_1_audio_url text DEFAULT null,
  p_shot_2_subject text DEFAULT null,
  p_shot_2_camera text DEFAULT null,
  p_shot_2_action text DEFAULT null,
  p_shot_2_dialogue text DEFAULT null,
  p_shot_2_sound text DEFAULT null,
  p_shot_2_audio_url text DEFAULT null
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_room public.story_rooms%rowtype;
  v_turn_count int;
  v_current_idx int;
  v_next_user_id uuid;
  v_total_turns int;
  v_max_turns int;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_room FROM public.story_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  IF v_room.current_turn_user_id IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'It is not your turn to write';
  END IF;

  SELECT count(*) INTO v_turn_count
  FROM public.story_turns WHERE room_id = p_room_id;
  v_turn_count := v_turn_count + 1;

  INSERT INTO public.story_turns (
    room_id, user_id, turn_index, scene_text,
    shot_1_subject, shot_1_camera, shot_1_action, shot_1_dialogue,
    shot_1_sound, shot_1_audio_url, shot_2_subject, shot_2_camera,
    shot_2_action, shot_2_dialogue, shot_2_sound, shot_2_audio_url
  ) VALUES (
    p_room_id, v_user_id, v_turn_count, p_scene_text,
    p_shot_1_subject, p_shot_1_camera, p_shot_1_action, p_shot_1_dialogue,
    p_shot_1_sound, p_shot_1_audio_url, p_shot_2_subject, p_shot_2_camera,
    p_shot_2_action, p_shot_2_dialogue, p_shot_2_sound, p_shot_2_audio_url
  );

  v_total_turns := pg_catalog.array_length(v_room.turn_order, 1);
  v_max_turns := COALESCE(v_room.scene_count, 3);

  IF v_turn_count >= v_max_turns THEN
    UPDATE public.story_rooms
    SET status = 'generating_media', current_turn_user_id = null
    WHERE id = p_room_id;

    RETURN pg_catalog.jsonb_build_object(
      'status', 'generating_media', 'turn_index', v_turn_count, 'completed', true
    );
  END IF;

  v_current_idx := pg_catalog.array_position(v_room.turn_order, v_user_id);
  IF v_current_idx IS NULL OR v_current_idx >= v_total_turns THEN
    v_next_user_id := v_room.turn_order[1];
  ELSE
    v_next_user_id := v_room.turn_order[v_current_idx + 1];
  END IF;

  UPDATE public.story_rooms
  SET current_turn_user_id = v_next_user_id, status = 'in_progress'
  WHERE id = p_room_id;

  RETURN pg_catalog.jsonb_build_object(
    'status', 'in_progress', 'turn_index', v_turn_count,
    'next_user_id', v_next_user_id, 'completed', false
  );
END;
$$;
