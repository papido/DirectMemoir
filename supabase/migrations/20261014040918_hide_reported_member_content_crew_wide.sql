-- Active member reports hide that member's content from everyone in the crew.
-- Return only the reported member IDs; report reasons and reporter identities
-- remain private to the moderation team.
CREATE FUNCTION moderation_private.list_hidden_crew_members(p_room_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT report.target_user_id
  FROM public.content_reports AS report
  WHERE report.room_id = p_room_id
    AND report.target_type = 'member'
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

CREATE FUNCTION public.get_hidden_crew_members(p_room_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT * FROM moderation_private.list_hidden_crew_members(p_room_id);
$$;

REVOKE ALL ON FUNCTION moderation_private.list_hidden_crew_members(uuid),
  public.get_hidden_crew_members(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.list_hidden_crew_members(uuid),
  public.get_hidden_crew_members(uuid) TO authenticated;
