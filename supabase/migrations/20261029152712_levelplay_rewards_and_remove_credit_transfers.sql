-- Block legacy clients as well as removing the transfer UI. Keep the signature
-- so old app versions receive an error instead of moving an earned reward.
CREATE OR REPLACE FUNCTION public.share_crew_credit(p_room_id uuid, p_recipient_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Credit transfers are no longer available';
END;
$$;
REVOKE ALL ON FUNCTION public.share_crew_credit(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Reservations count against their original UTC day even if the app exits.
-- That preserves the promised reward when the provider callback arrives late,
-- without letting abandoned attempts bypass the three-per-day budget.
CREATE TABLE public.levelplay_reward_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reward_day date NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC')::date,
  app_key text NOT NULL,
  ad_unit_id text NOT NULL,
  placement text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cancelled_at timestamptz,
  rewarded_at timestamptz,
  event_id text UNIQUE,
  ad_network text,
  auction_id text,
  CHECK (cancelled_at IS NULL OR rewarded_at IS NULL),
  CHECK ((event_id IS NULL) = (rewarded_at IS NULL))
);
CREATE INDEX levelplay_reward_attempts_user_day_idx
  ON public.levelplay_reward_attempts(user_id, reward_day);
ALTER TABLE public.levelplay_reward_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.levelplay_reward_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.levelplay_reward_attempts TO service_role;

-- Invoker rights: only the authenticated Edge Function service role may reserve,
-- cancel, or verify. A client close/reward event never grants a credit.
CREATE FUNCTION public.levelplay_reward_action(
  p_user_id uuid, p_action text, p_attempt_id uuid DEFAULT NULL,
  p_app_key text DEFAULT NULL, p_ad_unit_id text DEFAULT NULL,
  p_placement text DEFAULT NULL, p_event_id text DEFAULT NULL,
  p_ad_network text DEFAULT NULL, p_auction_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_balance int;
  v_now timestamptz := clock_timestamp();
  v_day date := (v_now AT TIME ZONE 'UTC')::date;
  v_used int;
  v_pending public.levelplay_reward_attempts%ROWTYPE;
  t public.levelplay_reward_attempts%ROWTYPE;
  v_granted boolean := false;
  v_duplicate boolean := false;
BEGIN
  -- Serialize all reservations and credits for an account, including concurrent
  -- devices, and use the same profile-first lock order as other credit ledgers.
  SELECT credits_balance INTO STRICT v_balance FROM public.profiles
    WHERE id=p_user_id FOR UPDATE;
  IF p_action='start' THEN
    IF coalesce(p_app_key,'')='' OR coalesce(p_ad_unit_id,'')='' OR coalesce(p_placement,'')='' THEN
      RAISE EXCEPTION 'Rewarded ads are not configured';
    END IF;
    SELECT * INTO v_pending FROM public.levelplay_reward_attempts
      WHERE user_id=p_user_id AND rewarded_at IS NULL AND cancelled_at IS NULL
        AND created_at > v_now - interval '10 minutes'
      ORDER BY created_at DESC LIMIT 1;
    IF v_pending.id IS NOT NULL THEN RAISE EXCEPTION 'Previous ad is awaiting confirmation'; END IF;
    SELECT count(*) INTO v_used FROM public.levelplay_reward_attempts
      WHERE user_id=p_user_id AND reward_day=v_day AND cancelled_at IS NULL;
    IF v_used >= 3 THEN RAISE EXCEPTION 'Daily ad limit reached'; END IF;
    INSERT INTO public.levelplay_reward_attempts(user_id,app_key,ad_unit_id,placement,reward_day)
      VALUES(p_user_id,p_app_key,p_ad_unit_id,p_placement,v_day) RETURNING * INTO t;
  ELSIF p_action IN ('verify','cancel') THEN
    SELECT * INTO STRICT t FROM public.levelplay_reward_attempts
      WHERE id=p_attempt_id AND user_id=p_user_id FOR UPDATE;
    IF p_action='cancel' THEN
      -- Only a display failure calls cancel. Never cancel on close/skip: the
      -- provider's reward event can arrive after the SDK's close event.
      IF t.rewarded_at IS NULL THEN
        UPDATE public.levelplay_reward_attempts SET cancelled_at=coalesce(cancelled_at,v_now) WHERE id=t.id;
      END IF;
    ELSE
      IF t.app_key IS DISTINCT FROM p_app_key OR t.placement IS DISTINCT FROM p_placement
        OR coalesce(p_event_id,'')='' OR length(p_event_id)>200 THEN
        RAISE EXCEPTION 'Ad verification mismatch';
      END IF;
      IF t.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Ad display was cancelled'; END IF;
      IF t.rewarded_at IS NOT NULL THEN
        IF t.event_id IS DISTINCT FROM p_event_id THEN RAISE EXCEPTION 'Attempt already rewarded'; END IF;
        v_duplicate := true;
      ELSE
        -- Global unique event_id also prevents replay against another account.
        UPDATE public.levelplay_reward_attempts SET rewarded_at=v_now,event_id=p_event_id,
          ad_network=left(p_ad_network,100),auction_id=left(p_auction_id,200) WHERE id=t.id;
        UPDATE public.profiles SET credits_balance=credits_balance+1 WHERE id=p_user_id
          RETURNING credits_balance INTO v_balance;
        v_granted := true;
      END IF;
    END IF;
  ELSIF p_action <> 'status' THEN
    RAISE EXCEPTION 'Unknown ad action';
  END IF;
  SELECT count(*) INTO v_used FROM public.levelplay_reward_attempts
    WHERE user_id=p_user_id AND reward_day=v_day AND cancelled_at IS NULL;
  SELECT * INTO v_pending FROM public.levelplay_reward_attempts
    WHERE user_id=p_user_id AND rewarded_at IS NULL AND cancelled_at IS NULL
      AND created_at > v_now - interval '10 minutes'
    ORDER BY created_at DESC LIMIT 1;
  RETURN jsonb_build_object('balance',v_balance,'serverNow',clock_timestamp(),
    'adDailyLimit',3,'adRemaining',greatest(0,3-v_used),
    'adResetsAt',((v_day+1)::timestamp AT TIME ZONE 'UTC'),
    'adPendingId',v_pending.id,'adPendingUntil',v_pending.created_at+interval '10 minutes',
    'adAttemptId',CASE WHEN p_action='start' THEN t.id END,
    'granted',v_granted,'duplicate',v_duplicate);
END;
$$;
REVOKE ALL ON FUNCTION public.levelplay_reward_action(uuid,text,uuid,text,text,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.levelplay_reward_action(uuid,text,uuid,text,text,text,text,text,text) TO service_role;
