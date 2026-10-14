-- Suspension no longer prevents crew entry or reading crew content. Existing
-- generation/write restrictions and legacy crew media takedowns still apply.
CREATE OR REPLACE FUNCTION moderation_private.room_available(p_room_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM moderation_private.media_removals WHERE room_id = p_room_id
    );
$$;
