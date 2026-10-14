-- A scene report identifies the scene's creator as target_user_id. Treat that
-- creator like a member/photo report target until the report is dismissed.
CREATE OR REPLACE FUNCTION moderation_private.list_hidden_crew_members(p_room_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH caller AS (
    SELECT (SELECT auth.uid()) AS user_id
  ),
  authorized_room AS (
    SELECT room.id, room.created_by
    FROM public.story_rooms AS room
    CROSS JOIN caller
    WHERE room.id = p_room_id
      AND caller.user_id IS NOT NULL
      AND moderation_private.room_available(room.id, caller.user_id)
      AND (
        room.created_by = caller.user_id
        OR EXISTS (
          SELECT 1
          FROM public.room_members AS membership
          WHERE membership.room_id = room.id
            AND membership.user_id = caller.user_id
        )
      )
  ),
  crew_members AS (
    SELECT room.created_by AS user_id
    FROM authorized_room AS room
    UNION
    SELECT membership.user_id
    FROM public.room_members AS membership
    JOIN authorized_room AS room ON room.id = membership.room_id
  )
  SELECT report.target_user_id
  FROM public.content_reports AS report
  JOIN authorized_room AS room ON room.id = report.room_id
  WHERE report.target_type IN ('member', 'photo', 'scene')
    AND report.target_user_id IS NOT NULL
    AND report.status IN ('new', 'reviewing', 'actioned')

  UNION

  SELECT block.blocked_id
  FROM public.user_blocks AS block
  WHERE block.blocker_id IN (SELECT crew_members.user_id FROM crew_members)
    AND block.blocked_id IN (SELECT crew_members.user_id FROM crew_members);
$$;

REVOKE ALL ON FUNCTION moderation_private.list_hidden_crew_members(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.list_hidden_crew_members(uuid)
  TO authenticated;
