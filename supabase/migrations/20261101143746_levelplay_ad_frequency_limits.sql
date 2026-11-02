-- Starts (including skips/abandonment) consume the original UTC day's budget.
-- Verified completions advance a persistent group of five across app sessions.
ALTER TABLE public.levelplay_reward_attempts
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN triggers_cooldown boolean NOT NULL DEFAULT false;
CREATE INDEX levelplay_reward_attempts_pending_idx
  ON public.levelplay_reward_attempts(user_id, created_at DESC)
  WHERE cancelled_at IS NULL;

CREATE TABLE public.levelplay_ad_pacing (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  completed_in_batch smallint NOT NULL DEFAULT 0 CHECK (completed_in_batch BETWEEN 0 AND 4),
  next_ad_at timestamptz,
  cooldown_until timestamptz
);
ALTER TABLE public.levelplay_ad_pacing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.levelplay_ad_pacing FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.levelplay_ad_pacing TO service_role;

CREATE OR REPLACE FUNCTION public.levelplay_reward_action(
  p_user_id uuid, p_action text, p_attempt_id uuid DEFAULT NULL,
  p_app_key text DEFAULT NULL, p_ad_unit_id text DEFAULT NULL,
  p_placement text DEFAULT NULL, p_event_id text DEFAULT NULL,
  p_ad_network text DEFAULT NULL, p_auction_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_balance int;
  v_now timestamptz;
  v_day date;
  v_used int;
  v_pending public.levelplay_reward_attempts%ROWTYPE;
  t public.levelplay_reward_attempts%ROWTYPE;
  pacing public.levelplay_ad_pacing%ROWTYPE;
  v_next timestamptz;
  v_granted boolean := false;
  v_duplicate boolean := false;
BEGIN
  -- Same profile-first lock order as revenue settlement. Every device and
  -- callback for this account shares the quota and pacing state atomically.
  SELECT credits_balance INTO STRICT v_balance FROM public.profiles
    WHERE id=p_user_id FOR UPDATE;
  v_now := clock_timestamp();
  v_day := (v_now AT TIME ZONE 'UTC')::date;
  INSERT INTO public.levelplay_ad_pacing(user_id) VALUES(p_user_id) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT pacing FROM public.levelplay_ad_pacing WHERE user_id=p_user_id FOR UPDATE;

  IF p_action='start' THEN
    IF coalesce(p_app_key,'')='' OR coalesce(p_ad_unit_id,'')='' OR coalesce(p_placement,'')='' THEN
      RAISE EXCEPTION 'Rewarded ads are not configured';
    END IF;
    SELECT count(*) INTO v_used FROM public.levelplay_reward_attempts
      WHERE user_id=p_user_id AND reward_day=v_day AND cancelled_at IS NULL;
    IF v_used >= 20 THEN RAISE EXCEPTION 'Daily ad limit reached'; END IF;
    SELECT * INTO v_pending FROM public.levelplay_reward_attempts
      WHERE user_id=p_user_id AND cancelled_at IS NULL
        AND (rewarded_at IS NULL OR closed_at IS NULL)
        AND created_at > v_now - interval '10 minutes'
      ORDER BY created_at DESC LIMIT 1;
    IF v_pending.id IS NOT NULL THEN RAISE EXCEPTION 'Previous ad is awaiting confirmation or closure'; END IF;
    IF pacing.cooldown_until > v_now THEN RAISE EXCEPTION 'Ad cooldown is still active'; END IF;
    IF pacing.next_ad_at > v_now THEN RAISE EXCEPTION 'Please wait 15 seconds between ads'; END IF;
    INSERT INTO public.levelplay_reward_attempts(user_id,app_key,ad_unit_id,placement,reward_day,reward_mode)
      VALUES(p_user_id,p_app_key,p_ad_unit_id,p_placement,v_day,
        CASE WHEN p_ad_network='revenue-v2' THEN 'revenue' ELSE 'fixed' END) RETURNING * INTO t;
  ELSIF p_action IN ('verify','cancel','close') THEN
    SELECT * INTO STRICT t FROM public.levelplay_reward_attempts
      WHERE id=p_attempt_id AND user_id=p_user_id FOR UPDATE;
    IF p_action='cancel' THEN
      -- Only a definite display failure releases a slot. Closing or skipping
      -- cannot cancel a completed/closed attempt or rewind the batch counter.
      IF t.rewarded_at IS NULL AND t.closed_at IS NULL THEN
        UPDATE public.levelplay_reward_attempts SET cancelled_at=coalesce(cancelled_at,v_now) WHERE id=t.id;
      END IF;
    ELSIF p_action='close' THEN
      -- Client closure can only delay the next start, never grant a reward.
      -- Repeated close events cannot extend a timer.
      IF t.cancelled_at IS NULL AND t.closed_at IS NULL THEN
        UPDATE public.levelplay_reward_attempts SET closed_at=v_now WHERE id=t.id;
        UPDATE public.levelplay_ad_pacing SET
          next_ad_at=greatest(next_ad_at,v_now+CASE WHEN t.triggers_cooldown THEN interval '10 minutes' ELSE interval '15 seconds' END),
          cooldown_until=CASE WHEN t.triggers_cooldown THEN greatest(cooldown_until,v_now+interval '10 minutes') ELSE cooldown_until END
          WHERE user_id=p_user_id RETURNING * INTO pacing;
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
        -- Only a new signed provider completion advances the batch. A late
        -- callback is counted when received, without rewriting its start day.
        UPDATE public.levelplay_reward_attempts SET rewarded_at=v_now,event_id=p_event_id,
          ad_network=left(p_ad_network,100),auction_id=left(p_auction_id,200),
          triggers_cooldown=(pacing.completed_in_batch=4) WHERE id=t.id;
        UPDATE public.levelplay_ad_pacing SET
          completed_in_batch=(pacing.completed_in_batch+1)%5,
          next_ad_at=greatest(next_ad_at,v_now+CASE WHEN pacing.completed_in_batch=4 THEN interval '10 minutes' ELSE interval '15 seconds' END),
          cooldown_until=CASE WHEN pacing.completed_in_batch=4 THEN greatest(cooldown_until,v_now+interval '10 minutes') ELSE cooldown_until END
          WHERE user_id=p_user_id RETURNING * INTO pacing;
        -- Preserve the promise for old fixed-reward reservations. Revenue
        -- reservations still earn credits only through report reconciliation.
        IF t.reward_mode='fixed' THEN
          UPDATE public.profiles SET credits_balance=credits_balance+1 WHERE id=p_user_id
            RETURNING credits_balance INTO v_balance;
          v_granted := true;
        END IF;
      END IF;
    END IF;
  ELSIF p_action <> 'status' THEN
    RAISE EXCEPTION 'Unknown ad action';
  END IF;
  SELECT count(*) INTO v_used FROM public.levelplay_reward_attempts
    WHERE user_id=p_user_id AND reward_day=v_day AND cancelled_at IS NULL;
  SELECT * INTO v_pending FROM public.levelplay_reward_attempts
    WHERE user_id=p_user_id AND cancelled_at IS NULL
      AND (rewarded_at IS NULL OR closed_at IS NULL)
      AND created_at > v_now - interval '10 minutes'
    ORDER BY created_at DESC LIMIT 1;
  v_next := greatest(pacing.next_ad_at,pacing.cooldown_until);
  RETURN jsonb_build_object('balance',v_balance,'serverNow',clock_timestamp(),
    'adDailyLimit',20,'adRemaining',greatest(0,20-v_used),
    'adResetsAt',((v_day+1)::timestamp AT TIME ZONE 'UTC'),
    'adPendingId',v_pending.id,'adPendingUntil',v_pending.created_at+interval '10 minutes',
    'adNextAllowedAt',CASE WHEN v_next>v_now THEN v_next END,
    'adCooldownUntil',CASE WHEN pacing.cooldown_until>v_now THEN pacing.cooldown_until END,
    'adBatchCompleted',pacing.completed_in_batch,'adBatchLimit',5,
    'adRevenueNanos',coalesce((SELECT progress_nanos FROM public.levelplay_revenue_wallets WHERE user_id=p_user_id),0),
    'adRevenuePending',(SELECT count(*) FROM public.levelplay_reward_attempts WHERE user_id=p_user_id AND reward_mode='revenue' AND rewarded_at IS NOT NULL AND revenue_settled_at IS NULL),
    'adAttemptId',CASE WHEN p_action='start' THEN t.id END,
    'granted',v_granted,'duplicate',v_duplicate);
END;
$$;
REVOKE ALL ON FUNCTION public.levelplay_reward_action(uuid,text,uuid,text,text,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.levelplay_reward_action(uuid,text,uuid,text,text,text,text,text,text) TO service_role;
