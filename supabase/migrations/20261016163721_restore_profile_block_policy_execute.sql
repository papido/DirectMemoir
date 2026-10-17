-- The profile SELECT policy invokes this helper as the authenticated role.
-- The final REVOKE in the blocking migration removed its earlier grant,
-- causing authenticated profile reads (and post-login profile loading) to fail.
GRANT EXECUTE ON FUNCTION moderation_private.users_blocked(uuid, uuid)
  TO authenticated;
