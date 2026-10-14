-- Preserve server-side author attribution for picture reports so the shared
-- crew visibility rule can hide the picture creator's content, including from
-- the creator when they reported their own picture.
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

  SELECT id INTO v_id FROM public.content_reports
    WHERE reporter_id = v_user AND room_id = p_room_id AND target_type = p_target_type
      AND movie_id IS NOT DISTINCT FROM p_movie_id
      AND scene_index IS NOT DISTINCT FROM p_scene_index
      AND (p_target_type <> 'member' OR target_user_id IS NOT DISTINCT FROM p_target_user_id)
      AND photo_slot IS NOT DISTINCT FROM p_photo_slot
      AND status IN ('new', 'reviewing')
    LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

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

    -- Intro/outro pictures belong to their saved story creator. Scene reference
    -- pictures use that scene's saved author, with the room creator as fallback.
    IF p_target_type = 'photo' AND p_photo_slot IN ('intro', 'outro') THEN
      v_subject := CASE
        WHEN v_story->>'created_by' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (v_story->>'created_by')::uuid
        ELSE v_room.created_by
      END;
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

-- Fix already-open reports created before photo authors were recorded.
UPDATE public.content_reports AS report
SET target_user_id = CASE
  WHEN report.photo_slot IN ('intro', 'outro') THEN coalesce(
    CASE
      WHEN report.evidence->'movie'->>'created_by' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (report.evidence->'movie'->>'created_by')::uuid
      ELSE NULL
    END,
    room.created_by
  )
  WHEN report.photo_slot = 'reference' THEN coalesce(
    CASE
      WHEN report.evidence->'scene'->>'user_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (report.evidence->'scene'->>'user_id')::uuid
      ELSE NULL
    END,
    room.created_by
  )
  ELSE room.created_by
END
FROM public.story_rooms AS room
WHERE room.id = report.room_id
  AND report.target_type = 'photo'
  AND report.target_user_id IS NULL;

-- Active photo reports hide the attributed creator's content for every crew
-- member, including the creator who submitted the report.
CREATE OR REPLACE FUNCTION moderation_private.list_hidden_crew_members(p_room_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT report.target_user_id
  FROM public.content_reports AS report
  WHERE report.room_id = p_room_id
    AND report.target_type IN ('member', 'photo')
    AND report.target_user_id IS NOT NULL
    AND report.status IN ('new', 'reviewing', 'actioned')
    AND (SELECT auth.uid()) IS NOT NULL
    AND moderation_private.room_available(p_room_id, (SELECT auth.uid()))
    AND EXISTS (
      SELECT 1
      FROM public.story_rooms AS room
      WHERE room.id = p_room_id
        AND (room.created_by = (SELECT auth.uid()) OR EXISTS (
          SELECT 1
          FROM public.room_members AS member
          WHERE member.room_id = room.id
            AND member.user_id = (SELECT auth.uid())
        ))
    );
$$;

REVOKE ALL ON FUNCTION moderation_private.list_hidden_crew_members(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.list_hidden_crew_members(uuid)
  TO authenticated;
