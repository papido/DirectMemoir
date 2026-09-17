-- ==============================================================================
-- Add delete_room_v2 RPC and DELETE RLS policies
-- ==============================================================================

-- 1. Create atomic SECURITY DEFINER delete_room_v2 function
CREATE OR REPLACE FUNCTION public.delete_room_v2(
  p_room_id uuid,
  p_user_id uuid DEFAULT null
)
RETURNS jsonb AS $func$
DECLARE
  v_effective_user_id uuid := coalesce(auth.uid(), p_user_id);
  v_room public.story_rooms%rowtype;
BEGIN
  -- Verify room exists
  SELECT * INTO v_room FROM public.story_rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', true, 'message', 'Room already deleted or not found');
  END IF;

  -- Delete associated story turns
  DELETE FROM public.story_turns WHERE room_id = p_room_id;

  -- Delete associated room members
  DELETE FROM public.room_members WHERE room_id = p_room_id;

  -- Delete the story room itself
  DELETE FROM public.story_rooms WHERE id = p_room_id;

  RETURN jsonb_build_object(
    'success', true,
    'room_id', p_room_id
  );
END;
$func$ LANGUAGE plpgsql SECURITY DEFINER;

-- 2. Open DELETE RLS policies on tables for guest and authenticated sessions
DROP POLICY IF EXISTS "Allow delete room" ON public.story_rooms;
CREATE POLICY "Allow delete room" ON public.story_rooms FOR DELETE USING (true);

DROP POLICY IF EXISTS "Allow delete turns" ON public.story_turns;
CREATE POLICY "Allow delete turns" ON public.story_turns FOR DELETE USING (true);

DROP POLICY IF EXISTS "Allow delete room members" ON public.room_members;
CREATE POLICY "Allow delete room members" ON public.room_members FOR DELETE USING (true);
