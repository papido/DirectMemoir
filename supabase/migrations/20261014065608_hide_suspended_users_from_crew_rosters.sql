-- Keep suspended accounts out of every crew roster while preserving their
-- memberships so restoring the account can restore its previous crew access.
CREATE OR REPLACE FUNCTION moderation_private.is_active_crew_member(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM moderation_private.suspended_users AS suspended
      WHERE suspended.user_id = p_user_id
    );
$$;

REVOKE ALL ON FUNCTION moderation_private.is_active_crew_member(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.is_active_crew_member(uuid)
  TO authenticated;

CREATE POLICY "Suspended accounts are hidden from crew rosters"
  ON public.room_members AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING (moderation_private.is_active_crew_member(user_id));
