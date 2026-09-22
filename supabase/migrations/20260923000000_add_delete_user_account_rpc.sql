-- ==============================================================================
-- Migration: Add atomic SECURITY DEFINER delete_user_account RPC
-- Complies with Apple Guideline 5.1.1(v) for account deletion
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.delete_user_account()
RETURNS jsonb AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not authenticated');
  END IF;

  -- 1. Remove room memberships
  DELETE FROM public.room_members WHERE user_id = v_user_id;

  -- 2. Nullify or remove user references in turns
  DELETE FROM public.story_turns WHERE user_id = v_user_id;

  -- 3. If rooms were created by this user and have no other members, cleanup or nullify
  UPDATE public.story_rooms SET created_by = NULL WHERE created_by = v_user_id;
  UPDATE public.story_rooms SET current_turn_user_id = NULL WHERE current_turn_user_id = v_user_id;

  -- 4. Delete user's public profile
  DELETE FROM public.profiles WHERE id = v_user_id;

  -- 5. Delete user from auth.users
  DELETE FROM auth.users WHERE id = v_user_id;

  RETURN jsonb_build_object('success', true);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
