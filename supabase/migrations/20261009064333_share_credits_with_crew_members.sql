CREATE OR REPLACE FUNCTION public.share_crew_credit(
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
  v_profile_count int;
  v_locked_profile_count int;
  v_sender_balance int;
  v_recipient_balance int;
BEGIN
  IF v_sender_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_room_id IS NULL OR p_recipient_id IS NULL OR p_recipient_id = v_sender_id THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'invalid_recipient');
  END IF;

  SELECT created_by INTO v_room_creator_id
  FROM public.story_rooms
  WHERE id = p_room_id;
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
  FROM public.profiles
  WHERE id IN (v_sender_id, p_recipient_id);
  IF v_profile_count <> 2 THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'profile_not_found');
  END IF;

  -- Lock balances in a stable order so opposite-direction transfers cannot deadlock.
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

REVOKE ALL ON FUNCTION public.share_crew_credit(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.share_crew_credit(uuid, uuid) TO authenticated;

-- Let an open crew screen refresh the signed-in user's balance after a transfer.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'profiles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
  END IF;
END;
$$;
