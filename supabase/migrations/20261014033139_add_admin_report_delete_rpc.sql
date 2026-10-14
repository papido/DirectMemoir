CREATE FUNCTION moderation_private.delete_report(p_report_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT moderation_private.is_admin() THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  DELETE FROM public.content_reports WHERE id = p_report_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Report not found';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION moderation_private.delete_report(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.delete_report(uuid) TO authenticated;

CREATE FUNCTION public.delete_content_report(p_report_id uuid)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT moderation_private.delete_report(p_report_id);
$$;

REVOKE ALL ON FUNCTION public.delete_content_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_content_report(uuid) TO authenticated;
