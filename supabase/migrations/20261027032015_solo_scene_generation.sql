-- Solo scenes reuse the authenticated, metered media pipeline in a private,
-- one-scene project. The client cannot create or mutate these backing records.
ALTER TABLE public.story_rooms ADD COLUMN is_solo boolean NOT NULL DEFAULT false;

CREATE TABLE public.solo_scenes (
  id uuid PRIMARY KEY REFERENCES public.story_rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 80),
  prompt text NOT NULL CHECK (length(btrim(prompt)) BETWEEN 10 AND 1000),
  style text NOT NULL CHECK (style IN ('Cinematic', 'Natural', 'Dreamy', 'Animation')),
  picture_path text,
  generation_request_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX solo_scenes_owner_created ON public.solo_scenes(user_id, created_at DESC, id);
ALTER TABLE public.solo_scenes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.solo_scenes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.solo_scenes TO authenticated;
GRANT ALL ON public.solo_scenes TO service_role;
CREATE POLICY "Owners read Solo scenes" ON public.solo_scenes FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND moderation_private.room_available(id, (SELECT auth.uid())));

-- Every existing RLS policy and join RPC uses this same function, so Solo
-- projects stay private even when accessed through an old crew join endpoint.
CREATE OR REPLACE FUNCTION moderation_private.room_available(p_room_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_user_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.story_rooms WHERE id = p_room_id AND is_solo AND created_by <> p_user_id)
    AND NOT EXISTS (SELECT 1 FROM moderation_private.suspended_users WHERE user_id = p_user_id)
    AND NOT EXISTS (SELECT 1 FROM moderation_private.media_removals WHERE room_id = p_room_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.user_blocks AS block WHERE block.is_active AND (
        (block.blocker_id = p_user_id AND block.blocked_id IN (
          SELECT member.user_id FROM public.room_members AS member WHERE member.room_id = p_room_id
          UNION SELECT room.created_by FROM public.story_rooms AS room WHERE room.id = p_room_id
        )) OR (block.blocked_id = p_user_id AND block.blocker_id IN (
          SELECT member.user_id FROM public.room_members AS member WHERE member.room_id = p_room_id
          UNION SELECT room.created_by FROM public.story_rooms AS room WHERE room.id = p_room_id
        ))
      )
    );
$$;

CREATE FUNCTION moderation_private.protect_solo_project()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (NEW.is_solo OR (TG_OP = 'UPDATE' AND OLD.is_solo))
    AND current_user NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'Solo projects are managed by the scene service';
  END IF;
  IF NEW.is_solo AND NEW.scene_count <> 1 THEN RAISE EXCEPTION 'Solo projects contain exactly one scene'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION moderation_private.protect_solo_project() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_solo_project BEFORE INSERT OR UPDATE ON public.story_rooms
  FOR EACH ROW EXECUTE FUNCTION moderation_private.protect_solo_project();

CREATE FUNCTION moderation_private.protect_solo_membership()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.story_rooms WHERE id = NEW.room_id AND is_solo AND created_by <> NEW.user_id) THEN
    RAISE EXCEPTION 'Solo projects cannot be joined';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION moderation_private.protect_solo_membership() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_solo_membership BEFORE INSERT OR UPDATE ON public.room_members
  FOR EACH ROW EXECUTE FUNCTION moderation_private.protect_solo_membership();

-- Service-only transaction; the Edge Function verifies identity and moderates
-- the title/prompt before calling it. A repeated ID must match its original input.
CREATE FUNCTION public.create_solo_scene(p_id uuid, p_user_id uuid, p_title text, p_prompt text, p_style text)
RETURNS public.solo_scenes LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_scene public.solo_scenes%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR NOT moderation_private.room_available(NULL, p_user_id) THEN RAISE EXCEPTION 'This account cannot create a scene'; END IF;
  SELECT * INTO v_scene FROM public.solo_scenes WHERE id = p_id;
  IF FOUND THEN
    IF v_scene.user_id <> p_user_id OR v_scene.title <> btrim(p_title) OR v_scene.prompt <> btrim(p_prompt) OR v_scene.style <> p_style THEN
      RAISE EXCEPTION 'Scene request does not match its original input';
    END IF;
    RETURN v_scene;
  END IF;
  IF (SELECT count(*) FROM public.solo_scenes WHERE user_id = p_user_id AND created_at > now() - interval '1 hour') >= 30 THEN
    RAISE EXCEPTION 'Please wait before creating more scenes';
  END IF;
  INSERT INTO public.story_rooms(id, title, genre, bpm, musical_key, created_by, current_turn_user_id,
    turn_order, status, project_type, scene_count, is_solo, story_seed)
    VALUES(p_id, btrim(p_title), p_style, 120, 'C Major', p_user_id, p_user_id,
      ARRAY[p_user_id], 'in_progress', 'micro_scene', 1, true, btrim(p_prompt));
  INSERT INTO public.room_members(room_id, user_id) VALUES(p_id, p_user_id);
  INSERT INTO public.micro_scene_stories(room_id, movie_id, seed_text, blueprint, initial_state, story_state,
    created_by, scene_inputs, include_story_cards)
    VALUES(p_id, p_id::text, btrim(p_prompt), '{}'::jsonb, '{}'::jsonb, '{}'::jsonb,
      p_user_id, jsonb_build_object('1', btrim(p_prompt)), false);
  INSERT INTO public.story_turns(room_id, user_id, turn_index, scene_text) VALUES(p_id, p_user_id, 1, btrim(p_prompt));
  INSERT INTO public.solo_scenes(id, user_id, title, prompt, style)
    VALUES(p_id, p_user_id, btrim(p_title), btrim(p_prompt), p_style) RETURNING * INTO v_scene;
  RETURN v_scene;
END;
$$;
REVOKE ALL ON FUNCTION public.create_solo_scene(uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_solo_scene(uuid,uuid,text,text,text) TO service_role;

-- Freeze the selected owner-bound picture and canonical job ID atomically.
-- Retrying admission reuses this ID and therefore cannot buy a second render.
CREATE FUNCTION public.prepare_solo_scene_render(p_id uuid, p_user_id uuid, p_picture_path text)
RETURNS public.solo_scenes LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_scene public.solo_scenes%ROWTYPE;
BEGIN
  SELECT * INTO v_scene FROM public.solo_scenes WHERE id = p_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR NOT moderation_private.room_available(p_id, p_user_id) THEN RAISE EXCEPTION 'Scene unavailable'; END IF;
  IF v_scene.generation_request_id IS NOT NULL THEN RETURN v_scene; END IF;
  IF p_picture_path IS NOT NULL AND (
    p_picture_path !~ ('^' || p_user_id::text || '/' || p_id::text || '/[0-9a-f-]{36}\.jpg$')
    OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'personal-scene-pictures' AND name = p_picture_path)
  ) THEN RAISE EXCEPTION 'Choose your own picture before generating'; END IF;
  UPDATE public.solo_scenes SET picture_path = p_picture_path, generation_request_id = gen_random_uuid()
    WHERE id = p_id RETURNING * INTO v_scene;
  UPDATE public.story_rooms SET scene_claims = jsonb_build_object(p_id::text || ':1',
    jsonb_build_object('user_id', p_user_id, 'username', (SELECT username FROM public.profiles WHERE id = p_user_id), 'reserved_at', now()))
    WHERE id = p_id;
  RETURN v_scene;
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_solo_scene_render(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_solo_scene_render(uuid,uuid,text) TO service_role;
