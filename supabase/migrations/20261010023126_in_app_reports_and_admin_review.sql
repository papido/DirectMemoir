-- Reports remain available to moderation after content/account deletion.
-- Privileged helpers live outside the exposed public schema; public RPCs are invokers.
CREATE SCHEMA IF NOT EXISTS moderation_private;
REVOKE ALL ON SCHEMA moderation_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA moderation_private TO authenticated, service_role;

CREATE TABLE moderation_private.restricted_rooms (
  room_id uuid PRIMARY KEY REFERENCES public.story_rooms(id) ON DELETE CASCADE,
  restricted_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE moderation_private.suspended_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  suspended_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE moderation_private.restricted_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE moderation_private.suspended_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moderation_private.restricted_rooms, moderation_private.suspended_users
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION moderation_private.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users
    WHERE id = (SELECT auth.uid()) AND lower(email) = 'fauzankamadev@gmail.com'
      AND email_confirmed_at IS NOT NULL AND NOT coalesce(is_anonymous, false));
$$;
CREATE FUNCTION moderation_private.room_available(p_room_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_user_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM moderation_private.suspended_users WHERE user_id = p_user_id)
    AND NOT EXISTS (SELECT 1 FROM moderation_private.restricted_rooms WHERE room_id = p_room_id);
$$;
CREATE FUNCTION public.get_report_admin_access()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.is_admin();
$$;
-- Service-only admission check, also used by Edge Functions before provider calls.
CREATE FUNCTION public.get_moderation_access_for_user(p_user_id uuid, p_room_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.room_available(p_room_id, p_user_id);
$$;

CREATE TABLE public.content_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL,
  room_id uuid NOT NULL,
  movie_id text,
  scene_index int CHECK (scene_index BETWEEN 1 AND 6),
  target_type text NOT NULL CHECK (target_type IN ('member', 'scene', 'photo', 'video', 'room')),
  target_user_id uuid,
  photo_slot text CHECK (photo_slot IN ('intro', 'outro', 'reference')),
  reason text NOT NULL CHECK (reason IN ('sexual_content', 'violence', 'harassment', 'hate', 'privacy', 'spam', 'other')),
  details text NOT NULL DEFAULT '' CHECK (length(details) <= 2000),
  evidence jsonb NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'actioned', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  review_notes text NOT NULL DEFAULT '',
  last_action text
);
CREATE INDEX content_reports_queue_idx ON public.content_reports(status, created_at);
CREATE INDEX content_reports_reporter_idx ON public.content_reports(reporter_id, created_at);
CREATE INDEX content_reports_room_idx ON public.content_reports(room_id);
ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.content_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.content_reports TO authenticated;
CREATE POLICY "Only verified report admin reads reports" ON public.content_reports
  FOR SELECT TO authenticated USING ((SELECT moderation_private.is_admin()));

CREATE TABLE public.report_review_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.content_reports(id) ON DELETE CASCADE,
  admin_id uuid NOT NULL,
  action text NOT NULL,
  notes text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX report_review_actions_report_idx ON public.report_review_actions(report_id, created_at);
ALTER TABLE public.report_review_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_review_actions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.report_review_actions TO authenticated;
CREATE POLICY "Only verified report admin reads action history" ON public.report_review_actions
  FOR SELECT TO authenticated USING ((SELECT moderation_private.is_admin()));

CREATE FUNCTION moderation_private.submit_report(
  p_room_id uuid, p_target_type text, p_reason text, p_details text,
  p_movie_id text, p_scene_index int, p_target_user_id uuid, p_photo_slot text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
    OR p_reason IS NULL OR p_reason NOT IN ('sexual_content','violence','harassment','hate','privacy','spam','other')
    OR length(coalesce(p_details, '')) > 2000
    OR (p_scene_index IS NOT NULL AND p_scene_index NOT BETWEEN 1 AND 6) THEN
    RAISE EXCEPTION 'Invalid report';
  END IF;
  SELECT * INTO v_room FROM public.story_rooms WHERE id = p_room_id;
  IF NOT FOUND OR (v_room.created_by IS DISTINCT FROM v_user AND NOT EXISTS (
    SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = v_user)) THEN
    RAISE EXCEPTION 'You can only report content from your crews';
  END IF;
  -- Serialize the per-reporter rate limit, so concurrent requests cannot evade it.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text, 91));
  IF (SELECT count(*) FROM public.content_reports WHERE reporter_id = v_user
    AND created_at > now() - interval '10 minutes') >= 5 THEN
    RAISE EXCEPTION 'Too many reports. Please try again in 10 minutes';
  END IF;
  SELECT id INTO v_id FROM public.content_reports
    WHERE reporter_id = v_user AND room_id = p_room_id AND target_type = p_target_type
      AND movie_id IS NOT DISTINCT FROM p_movie_id AND scene_index IS NOT DISTINCT FROM p_scene_index
      AND (p_target_type <> 'member' OR target_user_id IS NOT DISTINCT FROM p_target_user_id)
      AND photo_slot IS NOT DISTINCT FROM p_photo_slot
      AND status IN ('new', 'reviewing') LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  IF p_target_type = 'member' THEN
    IF p_target_user_id IS NULL OR p_target_user_id = v_user OR NOT EXISTS (
      SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = p_target_user_id
      UNION ALL SELECT 1 WHERE v_room.created_by = p_target_user_id) THEN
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
            WHERE room_id = p_room_id AND turn_index = p_scene_index ORDER BY created_at DESC LIMIT 1;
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
              AND response->>'masterVideoUrl' IS NOT NULL ORDER BY created_at DESC LIMIT 1;
        END IF;
      END IF;
    END IF;
    -- Attribution comes only from server-saved scene data. Never accept a client-supplied author.
    v_subject := CASE WHEN v_scene->>'user_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN (v_scene->>'user_id')::uuid ELSE NULL END;
    IF v_subject IS NOT NULL THEN
      SELECT jsonb_build_object('username', username, 'avatar_url', avatar_url)
        INTO v_profile FROM public.profiles WHERE id = v_subject;
    END IF;
  END IF;
  v_evidence := jsonb_build_object('room_title', v_room.title, 'profile', v_profile,
    'scene', v_scene, 'movie', v_story, 'media', v_media);
  INSERT INTO public.content_reports(reporter_id, room_id, movie_id, scene_index, target_type,
    target_user_id, photo_slot, reason, details, evidence)
    VALUES (v_user, p_room_id, p_movie_id, p_scene_index, p_target_type, v_subject,
      p_photo_slot, p_reason, coalesce(p_details, ''), v_evidence) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
CREATE FUNCTION public.submit_content_report(
  p_room_id uuid, p_target_type text, p_reason text, p_details text DEFAULT '',
  p_movie_id text DEFAULT NULL, p_scene_index int DEFAULT NULL,
  p_target_user_id uuid DEFAULT NULL, p_photo_slot text DEFAULT NULL
)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.submit_report(p_room_id, p_target_type, p_reason, p_details,
    p_movie_id, p_scene_index, p_target_user_id, p_photo_slot);
$$;

CREATE FUNCTION moderation_private.review_report(p_report_id uuid, p_action text, p_notes text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_report public.content_reports%ROWTYPE; v_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT moderation_private.is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;
  IF p_notes IS NULL OR length(trim(p_notes)) < 3 OR length(p_notes) > 2000 THEN
    RAISE EXCEPTION 'Add a review note (3–2000 characters)';
  END IF;
  SELECT * INTO v_report FROM public.content_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found'; END IF;
  IF p_action = 'review' THEN v_status := 'reviewing';
  ELSIF p_action = 'dismiss' THEN v_status := 'dismissed';
  ELSIF p_action = 'resolve' THEN v_status := 'actioned';
  ELSIF p_action = 'restrict_room' THEN
    INSERT INTO moderation_private.restricted_rooms(room_id) VALUES(v_report.room_id) ON CONFLICT DO NOTHING;
    v_status := 'actioned';
  ELSIF p_action = 'restore_room' THEN
    DELETE FROM moderation_private.restricted_rooms WHERE room_id = v_report.room_id;
    v_status := 'actioned';
  ELSIF p_action = 'suspend_user' THEN
    IF v_report.target_user_id IS NULL OR EXISTS (SELECT 1 FROM auth.users
      WHERE id = v_report.target_user_id AND lower(email) = 'fauzankamadev@gmail.com') THEN
      RAISE EXCEPTION 'This report has no suspendable account';
    END IF;
    INSERT INTO moderation_private.suspended_users(user_id) VALUES(v_report.target_user_id) ON CONFLICT DO NOTHING;
    v_status := 'actioned';
  ELSIF p_action = 'restore_user' THEN
    DELETE FROM moderation_private.suspended_users WHERE user_id = v_report.target_user_id;
    v_status := 'actioned';
  ELSE RAISE EXCEPTION 'Invalid review action'; END IF;
  UPDATE public.content_reports SET status = v_status, reviewed_by = auth.uid(),
    reviewed_at = now(), review_notes = trim(p_notes), last_action = p_action WHERE id = p_report_id;
  INSERT INTO public.report_review_actions(report_id, admin_id, action, notes)
    VALUES(p_report_id, auth.uid(), p_action, trim(p_notes));
END;
$$;
CREATE FUNCTION public.review_content_report(p_report_id uuid, p_action text, p_notes text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.review_report(p_report_id, p_action, p_notes);
$$;

-- Restrictive policies compose with existing membership policies rather than broadening them.
CREATE POLICY "Moderation restricts rooms" ON public.story_rooms AS RESTRICTIVE
  FOR ALL TO authenticated USING (moderation_private.room_available(id, (SELECT auth.uid())))
  WITH CHECK (moderation_private.room_available(id, (SELECT auth.uid())));
CREATE POLICY "Moderation restricts turns" ON public.story_turns AS RESTRICTIVE
  FOR ALL TO authenticated USING (moderation_private.room_available(room_id, (SELECT auth.uid())))
  WITH CHECK (moderation_private.room_available(room_id, (SELECT auth.uid())));
CREATE POLICY "Moderation restricts movie stories" ON public.micro_scene_stories AS RESTRICTIVE
  FOR ALL TO authenticated USING (moderation_private.room_available(room_id, (SELECT auth.uid())))
  WITH CHECK (moderation_private.room_available(room_id, (SELECT auth.uid())));
CREATE POLICY "Moderation restricts memberships" ON public.room_members AS RESTRICTIVE
  FOR SELECT TO authenticated USING (moderation_private.room_available(room_id, (SELECT auth.uid())));
-- Guest sessions use authenticated. Legacy public lobby policies must not expose
-- restricted crew content to signed-out Data API requests.
CREATE POLICY "Signed-out requests cannot read crews" ON public.story_rooms AS RESTRICTIVE
  FOR SELECT TO anon USING (false);
CREATE POLICY "Signed-out requests cannot read scenes" ON public.story_turns AS RESTRICTIVE
  FOR SELECT TO anon USING (false);
CREATE POLICY "Signed-out requests cannot read movies" ON public.micro_scene_stories AS RESTRICTIVE
  FOR SELECT TO anon USING (false);
CREATE POLICY "Signed-out requests cannot read crew members" ON public.room_members AS RESTRICTIVE
  FOR SELECT TO anon USING (false);

-- SECURITY DEFINER join/create/claim RPCs bypass RLS: enforce moderation on writes too.
CREATE FUNCTION moderation_private.enforce_room_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_room uuid;
BEGIN
  v_room := (to_jsonb(NEW)->>CASE WHEN TG_TABLE_NAME = 'story_rooms' THEN 'id' ELSE 'room_id' END)::uuid;
  IF EXISTS (SELECT 1 FROM moderation_private.restricted_rooms WHERE room_id = v_room) THEN
    RAISE EXCEPTION 'This crew has been restricted by moderation';
  END IF;
  IF auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM moderation_private.suspended_users WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Your account has been suspended by moderation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER moderation_room_write BEFORE INSERT OR UPDATE ON public.story_rooms
  FOR EACH ROW EXECUTE FUNCTION moderation_private.enforce_room_write();
CREATE TRIGGER moderation_member_write BEFORE INSERT OR UPDATE ON public.room_members
  FOR EACH ROW EXECUTE FUNCTION moderation_private.enforce_room_write();
CREATE TRIGGER moderation_turn_write BEFORE INSERT OR UPDATE ON public.story_turns
  FOR EACH ROW EXECUTE FUNCTION moderation_private.enforce_room_write();
CREATE TRIGGER moderation_story_write BEFORE INSERT OR UPDATE ON public.micro_scene_stories
  FOR EACH ROW EXECUTE FUNCTION moderation_private.enforce_room_write();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA moderation_private FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.is_admin(), moderation_private.room_available(uuid, uuid),
  moderation_private.submit_report(uuid,text,text,text,text,int,uuid,text),
  moderation_private.review_report(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.room_available(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.get_report_admin_access(),
  public.submit_content_report(uuid,text,text,text,text,int,uuid,text),
  public.review_content_report(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_report_admin_access(),
  public.submit_content_report(uuid,text,text,text,text,int,uuid,text),
  public.review_content_report(uuid,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.get_moderation_access_for_user(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_moderation_access_for_user(uuid,uuid) TO service_role;
