-- Existing crews must respect blocks as well as new joins. Private definer
-- lookups avoid recursive RLS on room_members/story_rooms.
CREATE OR REPLACE FUNCTION moderation_private.room_available(p_room_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_user_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM moderation_private.suspended_users WHERE user_id = p_user_id)
    AND NOT EXISTS (SELECT 1 FROM moderation_private.restricted_rooms WHERE room_id = p_room_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.user_blocks b WHERE
        ((b.blocker_id = p_user_id AND b.blocked_id IN (
          SELECT user_id FROM public.room_members WHERE room_id = p_room_id
          UNION SELECT created_by FROM public.story_rooms WHERE id = p_room_id))
        OR (b.blocked_id = p_user_id AND b.blocker_id IN (
          SELECT user_id FROM public.room_members WHERE room_id = p_room_id
          UNION SELECT created_by FROM public.story_rooms WHERE id = p_room_id)))
    );
$$;

CREATE OR REPLACE FUNCTION moderation_private.enforce_room_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_room uuid;
BEGIN
  v_room := (to_jsonb(NEW)->>CASE WHEN TG_TABLE_NAME = 'story_rooms' THEN 'id' ELSE 'room_id' END)::uuid;
  IF EXISTS (SELECT 1 FROM moderation_private.restricted_rooms WHERE room_id = v_room) THEN
    RAISE EXCEPTION 'This crew has been restricted by moderation';
  END IF;
  IF auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM moderation_private.suspended_users WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Your account has been suspended by moderation';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT moderation_private.room_available(v_room, auth.uid()) THEN
    RAISE EXCEPTION 'This crew is unavailable because of a blocked relationship';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION moderation_private.list_blocks()
RETURNS TABLE(user_id uuid, username text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT b.blocked_id, coalesce(p.username, 'Crew member') FROM public.user_blocks b
    LEFT JOIN public.profiles p ON p.id = b.blocked_id
    WHERE b.blocker_id = (SELECT auth.uid());
$$;
CREATE FUNCTION public.get_my_blocked_users()
RETURNS TABLE(user_id uuid, username text) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT * FROM moderation_private.list_blocks();
$$;
REVOKE ALL ON FUNCTION moderation_private.list_blocks(), public.get_my_blocked_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION moderation_private.list_blocks(), public.get_my_blocked_users() TO authenticated;

-- Store a durable takedown request before touching external storage. Failed
-- removals remain restricted and retryable, never falsely marked completed.
CREATE TABLE moderation_private.media_removals (
  room_id uuid PRIMARY KEY REFERENCES public.story_rooms(id) ON DELETE CASCADE,
  report_id uuid NOT NULL REFERENCES public.content_reports(id),
  requested_by uuid NOT NULL,
  notes text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX media_removals_report_idx ON moderation_private.media_removals(report_id);
ALTER TABLE moderation_private.media_removals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moderation_private.media_removals FROM PUBLIC, anon, authenticated;

CREATE FUNCTION moderation_private.begin_media_removal(p_report_id uuid, p_notes text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_room uuid;
BEGIN
  IF NOT moderation_private.is_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;
  IF length(trim(coalesce(p_notes, ''))) < 3 OR length(p_notes) > 2000 THEN RAISE EXCEPTION 'Add a review note'; END IF;
  SELECT room_id INTO v_room FROM public.content_reports WHERE id = p_report_id FOR UPDATE;
  IF v_room IS NULL THEN RAISE EXCEPTION 'Report not found'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.story_rooms WHERE id = v_room) THEN RAISE EXCEPTION 'Crew no longer exists'; END IF;
  PERFORM 1 FROM public.story_rooms WHERE id=v_room FOR UPDATE;
  IF EXISTS(SELECT 1 FROM moderation_private.media_removals WHERE room_id=v_room AND report_id<>p_report_id) THEN
    RAISE EXCEPTION 'Removal is already recorded for another report on this crew. Retry from that report';
  END IF;
  IF EXISTS(SELECT 1 FROM moderation_private.media_removals WHERE room_id=v_room AND completed_at IS NOT NULL) THEN
    RETURN v_room;
  END IF;
  INSERT INTO moderation_private.restricted_rooms(room_id) VALUES(v_room) ON CONFLICT DO NOTHING;
  INSERT INTO moderation_private.media_removals(room_id,report_id,requested_by,notes)
    VALUES(v_room,p_report_id,auth.uid(),trim(p_notes)) ON CONFLICT(room_id) DO NOTHING;
  UPDATE public.content_reports SET status='reviewing', last_action='remove_media_pending',
    review_notes=trim(p_notes), reviewed_by=auth.uid(), reviewed_at=now() WHERE id=p_report_id;
  INSERT INTO public.report_review_actions(report_id,admin_id,action,notes)
    VALUES(p_report_id,auth.uid(),'remove_media_pending',trim(p_notes));
  RETURN v_room;
END;
$$;
CREATE FUNCTION public.begin_report_media_removal(p_report_id uuid,p_notes text)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.begin_media_removal(p_report_id,p_notes);
$$;
CREATE FUNCTION moderation_private.finish_media_removal(p_room_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_request moderation_private.media_removals;
BEGIN
  SELECT * INTO v_request FROM moderation_private.media_removals WHERE room_id=p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Media removal was not requested'; END IF;
  IF v_request.completed_at IS NOT NULL THEN RETURN; END IF;
  UPDATE moderation_private.media_removals SET completed_at=now() WHERE room_id=p_room_id;
  UPDATE public.content_reports SET status='actioned',last_action='remove_media',reviewed_at=now(),
    reviewed_by=v_request.requested_by,review_notes=v_request.notes WHERE id=v_request.report_id;
  INSERT INTO public.report_review_actions(report_id,admin_id,action,notes)
    VALUES(v_request.report_id,v_request.requested_by,'remove_media',v_request.notes);
END;
$$;
CREATE FUNCTION public.finish_report_media_removal(p_room_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.finish_media_removal(p_room_id);
$$;
CREATE FUNCTION moderation_private.prevent_removed_room_restore()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM moderation_private.media_removals WHERE room_id=OLD.room_id)
    AND EXISTS(SELECT 1 FROM public.story_rooms WHERE id=OLD.room_id) THEN
    RAISE EXCEPTION 'Media removal is permanent; this crew cannot be restored';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER prevent_removed_room_restore BEFORE DELETE ON moderation_private.restricted_rooms
  FOR EACH ROW EXECUTE FUNCTION moderation_private.prevent_removed_room_restore();
REVOKE ALL ON FUNCTION moderation_private.begin_media_removal(uuid,text),
  public.begin_report_media_removal(uuid,text),moderation_private.finish_media_removal(uuid),
  public.finish_report_media_removal(uuid),moderation_private.prevent_removed_room_restore() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.begin_media_removal(uuid,text),public.begin_report_media_removal(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.finish_media_removal(uuid),public.finish_report_media_removal(uuid) TO service_role;

-- Validate publication too: modified clients cannot bypass the image gateway
-- by writing a new arbitrary hosted URL directly through the Data API or RPC.
CREATE TABLE moderation_private.approved_images (
  url text PRIMARY KEY,
  approved_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE moderation_private.approved_images ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moderation_private.approved_images FROM PUBLIC,anon,authenticated;
CREATE FUNCTION moderation_private.image_urls(p_value jsonb, p_is_image boolean DEFAULT false)
RETURNS SETOF text LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE v_key text; v_value jsonb;
BEGIN
  IF jsonb_typeof(p_value) = 'object' THEN
    FOR v_key,v_value IN SELECT * FROM jsonb_each(p_value) LOOP
      RETURN QUERY SELECT * FROM moderation_private.image_urls(v_value,
        v_key = ANY(ARRAY['reference_images','reference_image_urls','avatar_url',
          'character_a_image','character_b_image','character_a_url','character_b_url',
          'original_character_a_url','original_character_b_url','intro_image_url','custom_intro_image_url',
          'outro_image_url','person_image_url','image_url','imageUrl']));
    END LOOP;
  ELSIF jsonb_typeof(p_value) = 'array' THEN
    FOR v_value IN SELECT * FROM jsonb_array_elements(p_value) LOOP
      RETURN QUERY SELECT * FROM moderation_private.image_urls(v_value,p_is_image);
    END LOOP;
  ELSIF p_is_image AND jsonb_typeof(p_value)='string' AND (p_value #>> '{}') ~* '^https?://' THEN
    RETURN NEXT p_value #>> '{}';
  END IF;
END;
$$;
-- Preserve existing media without falsely claiming it has been scanned. New
-- URLs after this migration must come from the checked gateway/provider.
INSERT INTO moderation_private.approved_images(url)
  SELECT DISTINCT image FROM (
    SELECT to_jsonb(p) AS value FROM public.profiles p
    UNION ALL SELECT to_jsonb(r) FROM public.story_rooms r
    UNION ALL SELECT to_jsonb(t) FROM public.story_turns t
    UNION ALL SELECT to_jsonb(s) FROM public.micro_scene_stories s
  ) rows CROSS JOIN LATERAL moderation_private.image_urls(rows.value) AS image
  ON CONFLICT DO NOTHING;

CREATE FUNCTION moderation_private.enforce_approved_images()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_url text;
BEGIN
  IF auth.uid() IS NULL THEN
    -- Signup metadata is user-editable. Do not publish an unapproved avatar
    -- through the privileged Auth profile-creation trigger.
    IF TG_TABLE_NAME='profiles' THEN
      IF NEW.avatar_url IS NOT NULL
        AND NEW.avatar_url !~ '^https://api[.]dicebear[.]com/[0-9]+[.](x|[0-9]+)/bottts/(png|svg)[?]seed='
        AND NOT EXISTS(SELECT 1 FROM moderation_private.approved_images WHERE url=NEW.avatar_url) THEN
        NEW.avatar_url := 'https://api.dicebear.com/7.x/bottts/png?seed=' || NEW.id::text;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  FOR v_url IN SELECT * FROM moderation_private.image_urls(to_jsonb(NEW)) LOOP
    IF v_url !~ '^https://api[.]dicebear[.]com/[0-9]+[.](x|[0-9]+)/bottts/(png|svg)[?]seed='
      AND NOT EXISTS(SELECT 1 FROM moderation_private.approved_images WHERE url=v_url) THEN
      RAISE EXCEPTION 'Photo safety check required. Update the app and upload the photo again';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER approved_profile_images BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION moderation_private.enforce_approved_images();
CREATE TRIGGER approved_room_images BEFORE INSERT OR UPDATE ON public.story_rooms
  FOR EACH ROW EXECUTE FUNCTION moderation_private.enforce_approved_images();
CREATE TRIGGER approved_turn_images BEFORE INSERT OR UPDATE ON public.story_turns
  FOR EACH ROW EXECUTE FUNCTION moderation_private.enforce_approved_images();
CREATE TRIGGER approved_movie_images BEFORE INSERT OR UPDATE ON public.micro_scene_stories
  FOR EACH ROW EXECUTE FUNCTION moderation_private.enforce_approved_images();

CREATE FUNCTION moderation_private.storage_write_access(p_room_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS(SELECT 1 FROM moderation_private.restricted_rooms WHERE room_id=p_room_id);
$$;
CREATE FUNCTION public.get_room_storage_write_access(p_room_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.storage_write_access(p_room_id);
$$;
CREATE FUNCTION moderation_private.approve_image(p_url text,p_room_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT moderation_private.storage_write_access(p_room_id) THEN RETURN false; END IF;
  IF p_url IS NULL OR length(p_url)>4096 OR p_url !~ '^https://' THEN RAISE EXCEPTION 'Invalid approved image URL'; END IF;
  INSERT INTO moderation_private.approved_images(url) VALUES(p_url) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;
CREATE FUNCTION public.approve_uploaded_image(p_url text,p_room_id uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.approve_image(p_url,p_room_id);
$$;
REVOKE ALL ON FUNCTION moderation_private.image_urls(jsonb,boolean),moderation_private.enforce_approved_images(),
  moderation_private.storage_write_access(uuid), public.get_room_storage_write_access(uuid),
  moderation_private.approve_image(text,uuid),public.approve_uploaded_image(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.storage_write_access(uuid),public.get_room_storage_write_access(uuid),
  moderation_private.approve_image(text,uuid),public.approve_uploaded_image(text,uuid) TO service_role;

CREATE FUNCTION moderation_private.image_approved(p_url text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS(SELECT 1 FROM moderation_private.approved_images WHERE url=p_url);
$$;
CREATE FUNCTION public.get_image_publication_access(p_url text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.image_approved(p_url);
$$;
REVOKE ALL ON FUNCTION moderation_private.image_approved(text),public.get_image_publication_access(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.image_approved(text),public.get_image_publication_access(text) TO service_role;

-- Capture the custom picture actually displayed, not the generated intro it
-- replaced. The snapshot still comes exclusively from server-saved content.
CREATE FUNCTION moderation_private.correct_custom_photo_evidence()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.target_type='photo' AND NEW.photo_slot='intro'
    AND coalesce(NEW.evidence->'movie'->>'custom_intro_image_url','') <> '' THEN
    NEW.evidence := jsonb_set(NEW.evidence,'{media}',NEW.evidence->'movie'->'custom_intro_image_url');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER correct_custom_photo_evidence BEFORE INSERT ON public.content_reports
  FOR EACH ROW EXECUTE FUNCTION moderation_private.correct_custom_photo_evidence();
REVOKE ALL ON FUNCTION moderation_private.correct_custom_photo_evidence() FROM PUBLIC,anon,authenticated;
