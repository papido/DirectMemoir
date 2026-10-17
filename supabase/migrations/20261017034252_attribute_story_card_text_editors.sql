-- Editor IDs are assigned by the authenticated Edge Function, never by clients.
-- Keep IDs as attribution records, matching created_by, even if an account leaves.
ALTER TABLE public.micro_scene_stories
  ADD COLUMN intro_title_edited_by uuid,
  ADD COLUMN intro_title_editor_username text,
  ADD COLUMN epilogue_edited_by uuid,
  ADD COLUMN epilogue_editor_username text;

CREATE INDEX micro_scene_stories_intro_editor_idx
  ON public.micro_scene_stories (intro_title_edited_by)
  WHERE intro_title_edited_by IS NOT NULL;
CREATE INDEX micro_scene_stories_epilogue_editor_idx
  ON public.micro_scene_stories (epilogue_edited_by)
  WHERE epilogue_edited_by IS NOT NULL;
CREATE INDEX micro_scene_stories_creator_idx
  ON public.micro_scene_stories (created_by)
  WHERE created_by IS NOT NULL;

COMMENT ON COLUMN public.micro_scene_stories.intro_title_edited_by IS
  'Authenticated user who last changed the intro title; null means use created_by.';
COMMENT ON COLUMN public.micro_scene_stories.epilogue_edited_by IS
  'Authenticated user who last changed the epilogue; null means use created_by.';
-- Existing table grants already allow crew SELECT and prohibit client writes.
-- Preserve historical report targets: their evidence describes the old content.

CREATE OR REPLACE FUNCTION moderation_private.submit_report(
  p_room_id uuid, p_target_type text, p_reason text, p_details text,
  p_movie_id text, p_scene_index int, p_target_user_id uuid, p_photo_slot text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_room public.story_rooms%ROWTYPE;
  v_story jsonb;
  v_scene jsonb;
  v_profile jsonb;
  v_evidence jsonb;
  v_id uuid;
  v_subject uuid;
  v_media jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in to submit a report'; END IF;
  IF p_target_type IS NULL OR p_target_type NOT IN ('member','scene','photo','video','room')
    OR p_reason IS NULL OR p_reason NOT IN ('sexual_content','violence','harassment','hate','copyright','spam','other')
    OR length(coalesce(p_details, '')) > 2000
    OR (p_scene_index IS NOT NULL AND p_scene_index NOT BETWEEN 1 AND 6) THEN
    RAISE EXCEPTION 'Invalid report';
  END IF;

  SELECT * INTO v_room FROM public.story_rooms WHERE id = p_room_id;
  IF NOT FOUND OR (v_room.created_by IS DISTINCT FROM v_user AND NOT EXISTS (
    SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = v_user
  )) THEN
    RAISE EXCEPTION 'You can only report content from your crews';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text, 91));
  IF (SELECT count(*) FROM public.content_reports WHERE reporter_id = v_user
    AND created_at > now() - interval '10 minutes') >= 5 THEN
    RAISE EXCEPTION 'Too many reports. Please try again in 10 minutes';
  END IF;

  IF p_target_type = 'member' THEN
    IF p_target_user_id IS NULL OR p_target_user_id = v_user OR NOT EXISTS (
      SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = p_target_user_id
      UNION ALL SELECT 1 WHERE v_room.created_by = p_target_user_id
    ) THEN
      RAISE EXCEPTION 'Select another member of this crew';
    END IF;
    SELECT jsonb_build_object('username', username, 'avatar_url', avatar_url)
      INTO v_profile FROM public.profiles WHERE id = p_target_user_id;
    v_subject := p_target_user_id;
  ELSE
    IF p_target_type <> 'room' THEN
      SELECT to_jsonb(s) INTO v_story FROM public.micro_scene_stories s
        WHERE room_id = p_room_id AND movie_id = coalesce(p_movie_id, p_room_id::text);
      IF v_story IS NULL AND coalesce(p_movie_id, p_room_id::text) <> p_room_id::text THEN
        RAISE EXCEPTION 'This movie is no longer available';
      END IF;
      IF p_scene_index IS NOT NULL THEN
        v_scene := v_story->'scene_clips'->p_scene_index::text;
        IF v_scene IS NULL AND coalesce(p_movie_id, p_room_id::text) = p_room_id::text THEN
          SELECT to_jsonb(t) INTO v_scene FROM public.story_turns t
            WHERE room_id = p_room_id AND turn_index = p_scene_index
            ORDER BY created_at DESC LIMIT 1;
        END IF;
        IF v_scene IS NULL THEN RAISE EXCEPTION 'This scene is no longer available'; END IF;
      ELSIF p_target_type = 'scene' THEN
        RAISE EXCEPTION 'Choose a scene to report';
      END IF;

      IF p_target_type = 'photo' THEN
        IF p_photo_slot = 'intro' THEN v_media := v_story->'intro_image_url';
        ELSIF p_photo_slot = 'outro' THEN v_media := v_story->'outro_image_url';
        ELSIF p_photo_slot = 'reference' THEN
          v_media := coalesce(v_scene->'reference_image_urls', to_jsonb(v_room.reference_images));
        ELSE RAISE EXCEPTION 'Choose a picture to report'; END IF;
        IF v_media IS NULL OR v_media = 'null'::jsonb OR v_media = '[]'::jsonb THEN
          RAISE EXCEPTION 'This picture is no longer available';
        END IF;
      ELSE
        v_media := v_scene->'clip_video_url';
        IF v_media IS NULL AND coalesce(p_movie_id, p_room_id::text) = p_room_id::text THEN
          v_media := to_jsonb(v_room.final_video_url);
        END IF;
        IF v_media IS NULL AND p_target_type = 'video' THEN
          SELECT response->'masterVideoUrl' INTO v_media FROM public.generation_jobs
            WHERE room_id = p_room_id AND status = 'succeeded'
              AND (response->>'movieId' = p_movie_id OR strpos(response->>'masterVideoUrl',
                '/rooms/' || p_room_id::text || '/movies/' || p_movie_id || '/') > 0)
              AND response->>'masterVideoUrl' IS NOT NULL
            ORDER BY created_at DESC LIMIT 1;
        END IF;
      END IF;
    END IF;

    -- Resolve the displayed card's author from trusted saved editor fields.
    -- The client-supplied target cannot redirect an intro/outro report.
    IF p_target_type = 'photo' AND p_photo_slot IN ('intro', 'outro') THEN
      v_subject := coalesce(
        CASE WHEN p_photo_slot = 'intro'
          THEN (v_story->>'intro_title_edited_by')::uuid
          ELSE (v_story->>'epilogue_edited_by')::uuid
        END,
        CASE
          WHEN v_story->>'created_by' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (v_story->>'created_by')::uuid
          ELSE v_room.created_by
        END
      );
    ELSIF p_target_type = 'photo' AND p_photo_slot = 'reference' THEN
      v_subject := CASE
        WHEN v_scene->>'user_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (v_scene->>'user_id')::uuid
        ELSE v_room.created_by
      END;
    ELSE
      v_subject := CASE
        WHEN v_scene->>'user_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (v_scene->>'user_id')::uuid
        ELSE NULL
      END;
    END IF;

    IF v_subject IS NOT NULL THEN
      SELECT jsonb_build_object('username', username, 'avatar_url', avatar_url)
        INTO v_profile FROM public.profiles WHERE id = v_subject;
    END IF;
  END IF;

  SELECT id INTO v_id FROM public.content_reports
    WHERE reporter_id = v_user AND room_id = p_room_id AND target_type = p_target_type
      AND movie_id IS NOT DISTINCT FROM p_movie_id
      AND scene_index IS NOT DISTINCT FROM p_scene_index
      AND (NOT (p_target_type = 'member' OR
        (p_target_type = 'photo' AND p_photo_slot IN ('intro', 'outro')))
        OR target_user_id IS NOT DISTINCT FROM v_subject)
      AND photo_slot IS NOT DISTINCT FROM p_photo_slot
      AND status IN ('new', 'reviewing')
    LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  v_evidence := jsonb_build_object('room_title', v_room.title, 'profile', v_profile,
    'scene', v_scene, 'movie', v_story, 'media', v_media);
  INSERT INTO public.content_reports(
    reporter_id, room_id, movie_id, scene_index, target_type,
    target_user_id, photo_slot, reason, details, evidence
  ) VALUES (
    v_user, p_room_id, p_movie_id, p_scene_index, p_target_type,
    v_subject, p_photo_slot, p_reason, coalesce(p_details, ''), v_evidence
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION moderation_private.submit_report(uuid,text,text,text,text,int,uuid,text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION moderation_private.submit_report(uuid,text,text,text,text,int,uuid,text)
  TO authenticated;

