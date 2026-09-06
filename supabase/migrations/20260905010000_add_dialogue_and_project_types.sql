-- ==============================================================================
-- Add project_type to story_rooms & shot fields to story_turns
-- ==============================================================================

-- 1. Add project_type to story_rooms
ALTER TABLE public.story_rooms
ADD COLUMN IF NOT EXISTS project_type text DEFAULT 'normal_scene' CHECK (project_type IN ('normal_scene', 'music_video'));

-- 2. Add shot fields to story_turns for directed 2-shot scene building
ALTER TABLE public.story_turns
ADD COLUMN IF NOT EXISTS shot_1_subject text,
ADD COLUMN IF NOT EXISTS shot_1_camera text,
ADD COLUMN IF NOT EXISTS shot_1_action text,
ADD COLUMN IF NOT EXISTS shot_1_dialogue text,
ADD COLUMN IF NOT EXISTS shot_1_sound text,
ADD COLUMN IF NOT EXISTS shot_1_audio_url text,
ADD COLUMN IF NOT EXISTS shot_2_subject text,
ADD COLUMN IF NOT EXISTS shot_2_camera text,
ADD COLUMN IF NOT EXISTS shot_2_action text,
ADD COLUMN IF NOT EXISTS shot_2_dialogue text,
ADD COLUMN IF NOT EXISTS shot_2_sound text,
ADD COLUMN IF NOT EXISTS shot_2_audio_url text;

-- 3. Update advance_room_turn to accept shot fields and handle both 3-turn (30s) and 12-turn (2m) projects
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
RETURNS jsonb AS $$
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

  -- Count existing turns
  SELECT count(*) INTO v_turn_count FROM public.story_turns WHERE room_id = p_room_id;
  v_turn_count := v_turn_count + 1;

  -- Insert the new turn with full shot parameters
  INSERT INTO public.story_turns (
    room_id,
    user_id,
    turn_index,
    scene_text,
    shot_1_subject,
    shot_1_camera,
    shot_1_action,
    shot_1_dialogue,
    shot_1_sound,
    shot_1_audio_url,
    shot_2_subject,
    shot_2_camera,
    shot_2_action,
    shot_2_dialogue,
    shot_2_sound,
    shot_2_audio_url
  )
  VALUES (
    p_room_id,
    v_user_id,
    v_turn_count,
    p_scene_text,
    p_shot_1_subject,
    p_shot_1_camera,
    p_shot_1_action,
    p_shot_1_dialogue,
    p_shot_1_sound,
    p_shot_1_audio_url,
    p_shot_2_subject,
    p_shot_2_camera,
    p_shot_2_action,
    p_shot_2_dialogue,
    p_shot_2_sound,
    p_shot_2_audio_url
  );

  v_total_turns := array_length(v_room.turn_order, 1);
  v_max_turns := CASE WHEN COALESCE(v_room.duration_mode, '') = '2m' OR COALESCE(v_room.project_type, '') = 'music_video' THEN 12 ELSE 3 END;

  IF v_turn_count >= v_max_turns THEN
    -- Completed all scenes!
    UPDATE public.story_rooms
    SET status = 'generating_media',
        current_turn_user_id = null
    WHERE id = p_room_id;

    RETURN jsonb_build_object(
      'status', 'generating_media',
      'turn_index', v_turn_count,
      'completed', true
    );
  ELSE
    -- Find the next user in turn_order
    v_current_idx := array_position(v_room.turn_order, v_user_id);
    IF v_current_idx IS NULL OR v_current_idx >= v_total_turns THEN
      v_next_user_id := v_room.turn_order[1];
    ELSE
      v_next_user_id := v_room.turn_order[v_current_idx + 1];
    END IF;

    UPDATE public.story_rooms
    SET current_turn_user_id = v_next_user_id,
        status = 'in_progress'
    WHERE id = p_room_id;

    RETURN jsonb_build_object(
      'status', 'in_progress',
      'turn_index', v_turn_count,
      'next_user_id', v_next_user_id,
      'completed', false
    );
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
