-- Persist the requested dialogue language so retries and server-side rendering
-- use the same value that the owner selected in Direct Scene.
ALTER TABLE public.solo_scenes
  ADD COLUMN dialogue_language text NOT NULL DEFAULT 'English';

ALTER TABLE public.solo_scenes
  ADD CONSTRAINT solo_scenes_dialogue_language_check
  CHECK (dialogue_language IN (
    'Arabic', 'Chinese', 'English', 'French', 'German', 'Italian',
    'Japanese', 'Korean', 'Portuguese', 'Russian', 'Spanish'
  ));

DROP FUNCTION public.create_solo_scene(uuid, uuid, text, text, text);

CREATE FUNCTION public.create_solo_scene(
  p_id uuid,
  p_user_id uuid,
  p_title text,
  p_prompt text,
  p_style text,
  p_dialogue_language text DEFAULT 'English'
)
RETURNS public.solo_scenes
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_scene public.solo_scenes%ROWTYPE;
BEGIN
  IF p_dialogue_language NOT IN (
    'Arabic', 'Chinese', 'English', 'French', 'German', 'Italian',
    'Japanese', 'Korean', 'Portuguese', 'Russian', 'Spanish'
  ) THEN
    RAISE EXCEPTION 'Unsupported dialogue language';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR NOT moderation_private.room_available(NULL, p_user_id) THEN
    RAISE EXCEPTION 'This account cannot create a scene';
  END IF;

  SELECT * INTO v_scene FROM public.solo_scenes WHERE id = p_id;
  IF FOUND THEN
    IF v_scene.user_id <> p_user_id
      OR v_scene.title <> btrim(p_title)
      OR v_scene.prompt <> btrim(p_prompt)
      OR v_scene.style <> p_style
      OR v_scene.dialogue_language <> p_dialogue_language THEN
      RAISE EXCEPTION 'Scene request does not match its original input';
    END IF;
    RETURN v_scene;
  END IF;

  IF (
    SELECT count(*) FROM public.solo_scenes
    WHERE user_id = p_user_id AND created_at > now() - interval '1 hour'
  ) >= 30 THEN
    RAISE EXCEPTION 'Please wait before creating more scenes';
  END IF;

  INSERT INTO public.story_rooms(
    id, title, genre, bpm, musical_key, created_by, current_turn_user_id,
    turn_order, status, project_type, scene_count, is_solo, story_seed
  ) VALUES (
    p_id, btrim(p_title), p_style, 120, 'C Major', p_user_id, p_user_id,
    ARRAY[p_user_id], 'in_progress', 'micro_scene', 1, true, btrim(p_prompt)
  );

  INSERT INTO public.room_members(room_id, user_id)
  VALUES (p_id, p_user_id);

  INSERT INTO public.micro_scene_stories(
    room_id, movie_id, seed_text, blueprint, initial_state, story_state,
    created_by, scene_inputs, include_story_cards
  ) VALUES (
    p_id, p_id::text, btrim(p_prompt), '{}'::jsonb, '{}'::jsonb, '{}'::jsonb,
    p_user_id, jsonb_build_object('1', btrim(p_prompt)), false
  );

  INSERT INTO public.story_turns(room_id, user_id, turn_index, scene_text)
  VALUES (p_id, p_user_id, 1, btrim(p_prompt));

  INSERT INTO public.solo_scenes(
    id, user_id, title, prompt, style, dialogue_language
  ) VALUES (
    p_id, p_user_id, btrim(p_title), btrim(p_prompt), p_style,
    p_dialogue_language
  ) RETURNING * INTO v_scene;

  RETURN v_scene;
END;
$$;

REVOKE ALL ON FUNCTION public.create_solo_scene(uuid, uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_solo_scene(uuid, uuid, text, text, text, text)
  TO service_role;
