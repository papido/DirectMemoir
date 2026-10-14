-- Retire personal blocks without deleting their audit records. Active reports
-- remain responsible for hiding crew content.
CREATE OR REPLACE FUNCTION moderation_private.list_hidden_crew_members(p_room_id uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT report.target_user_id FROM public.content_reports report
  WHERE report.room_id = p_room_id
    AND report.target_type IN ('member', 'photo', 'scene')
    AND report.target_user_id IS NOT NULL
    AND report.status IN ('new', 'reviewing', 'actioned')
    AND auth.uid() IS NOT NULL
    AND moderation_private.room_available(p_room_id, auth.uid())
    AND (
      EXISTS (SELECT 1 FROM public.story_rooms WHERE id = p_room_id AND created_by = auth.uid())
      OR EXISTS (SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = auth.uid())
    );
$$;

REVOKE ALL ON FUNCTION moderation_private.list_hidden_crew_members(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.list_hidden_crew_members(uuid) TO authenticated;

DO $$
DECLARE v_signature text;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'public.block_crew_member(uuid,uuid)', 'public.unblock_crew_member(uuid)',
    'public.get_crew_block_status(uuid)', 'public.get_my_blocked_users()',
    'moderation_private.list_blocks()'
  ] LOOP
    IF to_regprocedure(v_signature) IS NOT NULL THEN
      EXECUTE 'REVOKE ALL ON FUNCTION ' || v_signature || ' FROM PUBLIC, anon, authenticated';
    END IF;
  END LOOP;
END;
$$;

CREATE FUNCTION moderation_private.is_crew_member(p_room_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.story_rooms WHERE id = p_room_id AND created_by = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = (SELECT auth.uid()))
  );
$$;
REVOKE ALL ON FUNCTION moderation_private.is_crew_member(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.is_crew_member(uuid) TO authenticated;

-- Membership removal must also revoke database reads, including for open clients.
CREATE POLICY "Crew membership required to read rooms" ON public.story_rooms AS RESTRICTIVE
  FOR SELECT TO authenticated USING (moderation_private.is_crew_member(id));
CREATE POLICY "Crew membership required to read members" ON public.room_members AS RESTRICTIVE
  FOR SELECT TO authenticated USING (moderation_private.is_crew_member(room_id));
CREATE POLICY "Crew membership required to read scenes" ON public.story_turns AS RESTRICTIVE
  FOR SELECT TO authenticated USING (moderation_private.is_crew_member(room_id));
CREATE POLICY "Crew membership required to read stories" ON public.micro_scene_stories AS RESTRICTIVE
  FOR SELECT TO authenticated USING (moderation_private.is_crew_member(room_id));

CREATE FUNCTION moderation_private.kick_crew_member(p_room_id uuid, p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_host uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT created_by INTO v_host FROM public.story_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
  IF v_host IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Only the host can kick crew members'; END IF;
  IF p_user_id IS NULL OR p_user_id = v_host THEN RAISE EXCEPTION 'The host cannot be kicked'; END IF;
  DELETE FROM public.room_members WHERE room_id = p_room_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'This person is no longer in the crew'; END IF;
  UPDATE public.story_rooms SET turn_order = array_remove(turn_order, p_user_id) WHERE id = p_room_id;
  -- The existing membership-delete trigger revokes the previous join approval.
END;
$$;
CREATE FUNCTION public.kick_crew_member(p_room_id uuid, p_user_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.kick_crew_member(p_room_id, p_user_id);
$$;
REVOKE ALL ON FUNCTION moderation_private.kick_crew_member(uuid,uuid), public.kick_crew_member(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.kick_crew_member(uuid,uuid), public.kick_crew_member(uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION moderation_private.share_crew_credit(
  p_room_id uuid,
  p_recipient_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_sender_id uuid := auth.uid();
  v_room_creator_id uuid;
  v_profile_count integer;
  v_locked_profile_count integer;
  v_sender_balance integer;
  v_recipient_balance integer;
BEGIN
  IF v_sender_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_room_id IS NULL OR p_recipient_id IS NULL OR p_recipient_id = v_sender_id THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'invalid_recipient');
  END IF;

  SELECT created_by INTO v_room_creator_id
  FROM public.story_rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'room_not_found');
  END IF;

  IF v_room_creator_id IS DISTINCT FROM v_sender_id AND NOT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = p_room_id AND user_id = v_sender_id
  ) THEN
    RAISE EXCEPTION 'Sender must be a member of this crew';
  END IF;

  IF v_room_creator_id IS DISTINCT FROM p_recipient_id AND NOT EXISTS (
    SELECT 1 FROM public.room_members
    WHERE room_id = p_room_id AND user_id = p_recipient_id
  ) THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'recipient_not_member');
  END IF;

  SELECT count(*) INTO v_profile_count
  FROM public.profiles WHERE id IN (v_sender_id, p_recipient_id);
  IF v_profile_count <> 2 THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'profile_not_found');
  END IF;

  PERFORM profile.id
  FROM public.profiles AS profile
  WHERE profile.id IN (v_sender_id, p_recipient_id)
  ORDER BY profile.id
  FOR UPDATE;
  GET DIAGNOSTICS v_locked_profile_count = ROW_COUNT;
  IF v_locked_profile_count <> 2 THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'profile_not_found');
  END IF;

  UPDATE public.profiles
  SET credits_balance = credits_balance - 1
  WHERE id = v_sender_id AND credits_balance > 0
  RETURNING credits_balance INTO v_sender_balance;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'insufficient_credits');
  END IF;

  UPDATE public.profiles
  SET credits_balance = credits_balance + 1
  WHERE id = p_recipient_id
  RETURNING credits_balance INTO v_recipient_balance;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'sender_balance', v_sender_balance,
    'recipient_balance', v_recipient_balance
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.share_crew_credit(p_room_id uuid, p_recipient_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.share_crew_credit(p_room_id, p_recipient_id);
$$;
REVOKE ALL ON FUNCTION moderation_private.share_crew_credit(uuid,uuid), public.share_crew_credit(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.share_crew_credit(uuid,uuid), public.share_crew_credit(uuid,uuid) TO authenticated;
