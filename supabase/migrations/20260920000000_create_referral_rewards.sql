-- ==============================================================================
-- Migration: Create referral_rewards table and atomic claim_referral_reward function
-- Prevents duplicate referral bonus credits when users leave and rejoin rooms
-- ==============================================================================

-- 1. Create referral_rewards table to persistently track rewarded referrals
CREATE TABLE IF NOT EXISTS public.referral_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL,
  invitee_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES public.story_rooms(id) ON DELETE CASCADE,
  credits_awarded int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Prevent multiple referral rewards for the same invitee & room
  CONSTRAINT unique_invitee_room UNIQUE (invitee_id, room_id)
);

-- Index for fast lookup on check
CREATE INDEX IF NOT EXISTS idx_referral_rewards_invitee_room ON public.referral_rewards (invitee_id, room_id);
CREATE INDEX IF NOT EXISTS idx_referral_rewards_host ON public.referral_rewards (host_id);

-- 2. Enable RLS
ALTER TABLE public.referral_rewards ENABLE ROW LEVEL SECURITY;

-- Allow anyone (authenticated / anon) to view referral rewards
DROP POLICY IF EXISTS "Anyone can view referral rewards" ON public.referral_rewards;
CREATE POLICY "Anyone can view referral rewards" ON public.referral_rewards FOR SELECT USING (true);

-- Allow authenticated / anon users to insert referral records
DROP POLICY IF EXISTS "Anyone can insert referral rewards" ON public.referral_rewards;
CREATE POLICY "Anyone can insert referral rewards" ON public.referral_rewards FOR INSERT WITH CHECK (true);

-- 3. Atomic RPC function to claim referral reward idempotently
CREATE OR REPLACE FUNCTION public.claim_referral_reward(
  p_host_id uuid,
  p_invitee_id uuid,
  p_room_id uuid,
  p_credits int DEFAULT 1
)
RETURNS jsonb AS $func$
DECLARE
  v_inserted_id uuid;
  v_new_balance int;
BEGIN
  -- Validate inputs and prevent self-referral
  IF p_host_id IS NULL OR p_invitee_id IS NULL OR p_room_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'rewarded', false, 'message', 'Missing required parameters');
  END IF;

  IF p_host_id = p_invitee_id THEN
    RETURN jsonb_build_object('success', false, 'rewarded', false, 'message', 'Host cannot refer themselves');
  END IF;

  -- Attempt to insert referral record; if already rewarded, DO NOTHING
  INSERT INTO public.referral_rewards (host_id, invitee_id, room_id, credits_awarded)
  VALUES (p_host_id, p_invitee_id, p_room_id, coalesce(p_credits, 1))
  ON CONFLICT (invitee_id, room_id) DO NOTHING
  RETURNING id INTO v_inserted_id;

  -- If conflict occurred, v_inserted_id will be null: do NOT grant credits again
  IF v_inserted_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', true,
      'rewarded', false,
      'message', 'Referral reward already claimed previously for this user and room'
    );
  END IF;

  -- Grant credit to host profile
  UPDATE public.profiles
  SET credits_balance = credits_balance + coalesce(p_credits, 1)
  WHERE id = p_host_id
  RETURNING credits_balance INTO v_new_balance;

  RETURN jsonb_build_object(
    'success', true,
    'rewarded', true,
    'credits_awarded', coalesce(p_credits, 1),
    'new_balance', v_new_balance
  );
END;
$func$ LANGUAGE plpgsql SECURITY DEFINER;

