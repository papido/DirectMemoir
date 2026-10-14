-- Make suspension terminal at the database API too; the app follows the
-- suspension RPC with the existing permanent reported-user media purge.
CREATE OR REPLACE FUNCTION moderation_private.review_report(
  p_report_id uuid,
  p_action text,
  p_notes text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_report public.content_reports%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT moderation_private.is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_action IS DISTINCT FROM 'suspend_user' THEN
    RAISE EXCEPTION 'Only permanent account suspension is supported';
  END IF;
  IF p_notes IS NULL OR length(trim(p_notes)) < 3 OR length(p_notes) > 2000 THEN
    RAISE EXCEPTION 'Add a review note (3–2000 characters)';
  END IF;

  SELECT * INTO v_report
  FROM public.content_reports
  WHERE id = p_report_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Report not found';
  END IF;
  IF v_report.target_user_id IS NULL OR EXISTS (
    SELECT 1
    FROM auth.users
    WHERE id = v_report.target_user_id
      AND lower(email) = 'fauzankamadev@gmail.com'
  ) THEN
    RAISE EXCEPTION 'This report has no suspendable account';
  END IF;

  INSERT INTO moderation_private.suspended_users(user_id)
  VALUES (v_report.target_user_id)
  ON CONFLICT DO NOTHING;

  UPDATE public.content_reports
  SET status = 'actioned',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_notes = trim(p_notes),
      last_action = 'suspend_user'
  WHERE id = p_report_id;

  INSERT INTO public.report_review_actions(report_id, admin_id, action, notes)
  VALUES (p_report_id, auth.uid(), 'suspend_user', trim(p_notes));
END;
$$;
