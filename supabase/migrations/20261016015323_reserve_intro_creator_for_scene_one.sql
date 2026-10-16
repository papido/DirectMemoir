-- The movie creator also generates the initial intro picture. Give that
-- director Scene 1, then rotate through the host and remaining crew in join
-- order for the following scenes.
CREATE OR REPLACE FUNCTION moderation_private.movie_directors(
  p_room_id uuid,
  p_creator uuid
)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ARRAY(
    SELECT roster.user_id
    FROM (
      SELECT room.created_by AS user_id, '-infinity'::timestamptz AS joined_at
      FROM public.story_rooms AS room
      WHERE room.id = p_room_id
      UNION ALL
      SELECT member.user_id, member.joined_at
      FROM public.room_members AS member
      JOIN public.story_rooms AS room ON room.id = member.room_id
      WHERE member.room_id = p_room_id
        AND member.user_id IS DISTINCT FROM room.created_by
    ) AS roster
    ORDER BY (roster.user_id = p_creator) DESC, roster.joined_at, roster.user_id
  );
$$;

REVOKE ALL ON FUNCTION moderation_private.movie_directors(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
