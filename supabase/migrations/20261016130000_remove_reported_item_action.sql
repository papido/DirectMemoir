-- Stage and audit removal of a specific reported media item. The Edge Function
-- removes the stored object and its references before completing the report.
CREATE FUNCTION moderation_private.begin_reported_item_removal(
  p_report_id uuid,
  p_notes text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_report public.content_reports%ROWTYPE;
  v_media jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT moderation_private.is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_notes IS NULL OR length(trim(p_notes)) < 3 OR length(p_notes) > 2000 THEN
    RAISE EXCEPTION 'Add a review note (3–2000 characters)';
  END IF;

  SELECT * INTO v_report
  FROM public.content_reports
  WHERE id = p_report_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found'; END IF;
  IF v_report.last_action = 'remove_reported_item' AND v_report.status = 'actioned' THEN
    RETURN pg_catalog.jsonb_build_object('success', true, 'already_done', true);
  END IF;
  IF v_report.status NOT IN ('new', 'reviewing') THEN
    RAISE EXCEPTION 'This report is already closed';
  END IF;
  IF v_report.last_action = 'remove_reported_item_pending' THEN
    RETURN pg_catalog.jsonb_build_object('success', true, 'already_pending', true);
  END IF;
  IF v_report.target_type NOT IN ('photo', 'scene', 'video') THEN
    RAISE EXCEPTION 'This report does not identify a removable media item';
  END IF;
  IF v_report.target_type = 'photo' AND (v_report.photo_slot IS NULL OR
      v_report.photo_slot NOT IN ('intro', 'outro', 'reference')) THEN
    RAISE EXCEPTION 'This report does not identify a picture';
  END IF;
  IF v_report.target_type = 'scene' AND v_report.scene_index IS NULL THEN
    RAISE EXCEPTION 'This report does not identify a scene';
  END IF;

  v_media := v_report.evidence->'media';
  IF (v_media IS NULL OR v_media = 'null'::jsonb OR v_media = '[]'::jsonb)
     AND v_report.target_type IN ('scene', 'video') THEN
    v_media := v_report.evidence->'scene'->'clip_video_url';
  END IF;
  IF v_media IS NULL OR v_media = 'null'::jsonb OR v_media = '[]'::jsonb OR
     (pg_catalog.jsonb_typeof(v_media) NOT IN ('string', 'array')) THEN
    RAISE EXCEPTION 'The reported media is no longer available';
  END IF;

  UPDATE public.content_reports
  SET status = 'reviewing',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_notes = trim(p_notes),
      last_action = 'remove_reported_item_pending'
  WHERE id = p_report_id;
  INSERT INTO public.report_review_actions(report_id, admin_id, action, notes)
  VALUES (p_report_id, auth.uid(), 'remove_reported_item_pending', trim(p_notes));

  RETURN pg_catalog.jsonb_build_object('success', true, 'already_pending', false);
END;
$$;

CREATE FUNCTION public.begin_reported_item_removal(p_report_id uuid, p_notes text)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT moderation_private.begin_reported_item_removal(p_report_id, p_notes);
$$;

CREATE FUNCTION moderation_private.finish_reported_item_removal(p_report_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_report public.content_reports%ROWTYPE;
BEGIN
  SELECT * INTO v_report
  FROM public.content_reports
  WHERE id = p_report_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found'; END IF;
  IF v_report.status = 'actioned' AND v_report.last_action = 'remove_reported_item' THEN
    RETURN;
  END IF;
  IF v_report.status <> 'reviewing' OR v_report.last_action <> 'remove_reported_item_pending' THEN
    RAISE EXCEPTION 'Reported item removal was not started';
  END IF;

  UPDATE public.content_reports
  SET status = 'actioned',
      reviewed_at = now(),
      last_action = 'remove_reported_item'
  WHERE id = p_report_id;
  INSERT INTO public.report_review_actions(report_id, admin_id, action, notes)
  VALUES (p_report_id, v_report.reviewed_by, 'remove_reported_item', v_report.review_notes);
END;
$$;

CREATE FUNCTION public.finish_reported_item_removal(p_report_id uuid)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT moderation_private.finish_reported_item_removal(p_report_id);
$$;

REVOKE ALL ON FUNCTION moderation_private.begin_reported_item_removal(uuid, text),
  public.begin_reported_item_removal(uuid, text),
  moderation_private.finish_reported_item_removal(uuid),
  public.finish_reported_item_removal(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.begin_reported_item_removal(uuid, text),
  public.begin_reported_item_removal(uuid, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.finish_reported_item_removal(uuid),
  public.finish_reported_item_removal(uuid)
  TO service_role;
