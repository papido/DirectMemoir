-- Retire generic crew restriction while keeping rooms from older crew-wide
-- takedowns unavailable after their stored media was removed or removal failed.
CREATE OR REPLACE FUNCTION moderation_private.room_available(p_room_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_user_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM moderation_private.suspended_users WHERE user_id = p_user_id
    )
    AND NOT EXISTS (
      SELECT 1 FROM moderation_private.media_removals WHERE room_id = p_room_id
    );
$$;

CREATE OR REPLACE FUNCTION moderation_private.enforce_room_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_room uuid;
BEGIN
  v_room := (to_jsonb(NEW)->>CASE WHEN TG_TABLE_NAME = 'story_rooms' THEN 'id' ELSE 'room_id' END)::uuid;
  IF EXISTS (
    SELECT 1 FROM moderation_private.media_removals WHERE room_id = v_room
  ) THEN
    RAISE EXCEPTION 'This crew has an existing permanent media removal';
  END IF;
  IF auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM moderation_private.suspended_users WHERE user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Your account has been suspended by moderation';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT moderation_private.room_available(v_room, auth.uid()) THEN
    RAISE EXCEPTION 'This crew is unavailable because of a blocked relationship';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION moderation_private.storage_write_access(p_room_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM moderation_private.media_removals WHERE room_id = p_room_id
  );
$$;

-- Remove legacy crew-wide media takedown entry points and their restore lock.
DROP TRIGGER IF EXISTS prevent_removed_room_restore ON moderation_private.restricted_rooms;
DROP FUNCTION IF EXISTS moderation_private.prevent_removed_room_restore();
DROP FUNCTION IF EXISTS public.begin_report_media_removal(uuid, text);
DROP FUNCTION IF EXISTS public.finish_report_media_removal(uuid);
DROP FUNCTION IF EXISTS moderation_private.begin_media_removal(uuid, text);
DROP FUNCTION IF EXISTS moderation_private.finish_media_removal(uuid);
DROP TABLE moderation_private.restricted_rooms;

-- Keep older request rows for audit/history, but new requests are scoped to the
-- reported account and can be retried safely after a partial storage failure.
CREATE TABLE moderation_private.reported_user_media_removals (
  report_id uuid PRIMARY KEY REFERENCES public.content_reports(id) ON DELETE CASCADE,
  target_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES auth.users(id),
  notes text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
ALTER TABLE moderation_private.reported_user_media_removals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moderation_private.reported_user_media_removals FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION moderation_private.review_report(p_report_id uuid, p_action text, p_notes text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_report public.content_reports%ROWTYPE; v_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT moderation_private.is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_notes IS NULL OR length(trim(p_notes)) < 3 OR length(p_notes) > 2000 THEN
    RAISE EXCEPTION 'Add a review note (3–2000 characters)';
  END IF;
  SELECT * INTO v_report FROM public.content_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found'; END IF;

  IF p_action = 'suspend_user' THEN
    IF v_report.target_user_id IS NULL OR EXISTS (
      SELECT 1 FROM auth.users
      WHERE id = v_report.target_user_id AND lower(email) = 'fauzankamadev@gmail.com'
    ) THEN
      RAISE EXCEPTION 'This report has no suspendable account';
    END IF;
    INSERT INTO moderation_private.suspended_users(user_id)
      VALUES(v_report.target_user_id) ON CONFLICT DO NOTHING;
    v_status := 'actioned';
  ELSIF p_action = 'restore_user' THEN
    DELETE FROM moderation_private.suspended_users WHERE user_id = v_report.target_user_id;
    v_status := 'actioned';
  ELSE
    RAISE EXCEPTION 'Invalid review action';
  END IF;

  UPDATE public.content_reports SET status = v_status, reviewed_by = auth.uid(),
    reviewed_at = now(), review_notes = trim(p_notes), last_action = p_action WHERE id = p_report_id;
  INSERT INTO public.report_review_actions(report_id, admin_id, action, notes)
    VALUES(p_report_id, auth.uid(), p_action, trim(p_notes));
END;
$$;

CREATE FUNCTION moderation_private.begin_reported_user_media_removal(p_report_id uuid, p_notes text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_report public.content_reports%ROWTYPE; v_existing uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT moderation_private.is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_notes IS NULL OR length(trim(p_notes)) < 3 OR length(p_notes) > 2000 THEN
    RAISE EXCEPTION 'Add a review note (3–2000 characters)';
  END IF;
  SELECT * INTO v_report FROM public.content_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found'; END IF;
  IF v_report.target_user_id IS NULL OR EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = v_report.target_user_id AND lower(email) = 'fauzankamadev@gmail.com'
  ) THEN
    RAISE EXCEPTION 'This report has no removable account media';
  END IF;

  SELECT target_user_id INTO v_existing
  FROM moderation_private.reported_user_media_removals
  WHERE report_id = p_report_id FOR UPDATE;
  IF FOUND THEN
    IF v_existing IS DISTINCT FROM v_report.target_user_id THEN
      RAISE EXCEPTION 'Reported account changed; removal request cannot be reused';
    END IF;
    RETURN v_existing;
  END IF;

  INSERT INTO moderation_private.reported_user_media_removals(
    report_id, target_user_id, requested_by, notes
  ) VALUES (p_report_id, v_report.target_user_id, auth.uid(), trim(p_notes));
  UPDATE public.content_reports SET status = 'reviewing', last_action = 'remove_media_pending',
    review_notes = trim(p_notes), reviewed_by = auth.uid(), reviewed_at = now()
  WHERE id = p_report_id;
  INSERT INTO public.report_review_actions(report_id, admin_id, action, notes)
    VALUES(p_report_id, auth.uid(), 'remove_media_pending', trim(p_notes));
  RETURN v_report.target_user_id;
END;
$$;

CREATE FUNCTION public.begin_reported_user_media_removal(p_report_id uuid, p_notes text)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.begin_reported_user_media_removal(p_report_id, p_notes);
$$;

CREATE FUNCTION moderation_private.finish_reported_user_media_removal(p_report_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_request moderation_private.reported_user_media_removals%ROWTYPE;
BEGIN
  SELECT * INTO v_request
  FROM moderation_private.reported_user_media_removals
  WHERE report_id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Media removal was not requested'; END IF;
  IF v_request.completed_at IS NOT NULL THEN RETURN; END IF;

  UPDATE moderation_private.reported_user_media_removals
  SET completed_at = now() WHERE report_id = p_report_id;
  UPDATE public.content_reports SET status = 'actioned', last_action = 'remove_media',
    reviewed_at = now(), reviewed_by = v_request.requested_by, review_notes = v_request.notes
  WHERE id = p_report_id;
  INSERT INTO public.report_review_actions(report_id, admin_id, action, notes)
    VALUES(p_report_id, v_request.requested_by, 'remove_media', v_request.notes);
END;
$$;

CREATE FUNCTION public.finish_reported_user_media_removal(p_report_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.finish_reported_user_media_removal(p_report_id);
$$;

REVOKE ALL ON FUNCTION moderation_private.review_report(uuid, text, text),
  moderation_private.begin_reported_user_media_removal(uuid, text),
  public.begin_reported_user_media_removal(uuid, text),
  moderation_private.finish_reported_user_media_removal(uuid),
  public.finish_reported_user_media_removal(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.review_report(uuid, text, text),
  moderation_private.begin_reported_user_media_removal(uuid, text),
  public.begin_reported_user_media_removal(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.finish_reported_user_media_removal(uuid),
  public.finish_reported_user_media_removal(uuid) TO service_role;
