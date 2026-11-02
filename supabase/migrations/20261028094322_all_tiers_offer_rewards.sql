-- All resolved country tiers now use CPX Research and Torox.
CREATE OR REPLACE FUNCTION public.free_reward_ad_action(
  p_user_id uuid, p_action text, p_attempt_id uuid DEFAULT NULL,
  p_ad_unit_id text DEFAULT NULL, p_event_id text DEFAULT NULL,
  p_country text DEFAULT NULL, p_tier int DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  a public.free_reward_accounts%ROWTYPE;
  t public.free_ad_attempts%ROWTYPE;
  v_balance int;
  v_now timestamptz := clock_timestamp();
  v_granted boolean := false;
BEGIN
  SELECT credits_balance INTO STRICT v_balance FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  INSERT INTO public.free_reward_accounts(user_id) VALUES (p_user_id) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT a FROM public.free_reward_accounts WHERE user_id = p_user_id FOR UPDATE;

  IF p_action = 'geo' THEN
    IF p_country !~ '^[A-Z]{2}$' OR p_tier NOT BETWEEN 1 AND 3 OR p_tier IS NULL THEN
      RAISE EXCEPTION 'Invalid country classification';
    END IF;
    a.country_code := p_country; a.tier := p_tier; a.geo_checked_at := v_now;
  ELSIF p_action = 'start' THEN
    RAISE EXCEPTION 'Video rewards have been retired';
  ELSIF p_action IN ('close', 'verify', 'cancel') THEN
    SELECT * INTO STRICT t FROM public.free_ad_attempts WHERE id = p_attempt_id AND user_id = p_user_id FOR UPDATE;
    IF p_action = 'verify' THEN
      IF t.ad_unit_id IS DISTINCT FROM p_ad_unit_id OR coalesce(p_event_id, '') = '' THEN RAISE EXCEPTION 'Ad verification mismatch'; END IF;
      IF EXISTS (SELECT 1 FROM public.free_ad_attempts WHERE event_id = p_event_id AND id <> t.id) THEN
        RAISE EXCEPTION 'Replayed ad event';
      END IF;
      IF t.event_id IS NOT NULL AND t.event_id <> p_event_id THEN RAISE EXCEPTION 'Attempt already verified'; END IF;
    END IF;
    IF t.settled_at IS NULL AND t.cancelled_at IS NULL THEN
      IF p_action = 'cancel' THEN
        -- Cancellation is only for a failed display, never an earned reward.
        IF t.verified_at IS NULL THEN t.cancelled_at := v_now; END IF;
      ELSIF p_action = 'close' THEN
        t.closed_at := coalesce(t.closed_at, v_now);
        a.next_ad_at := greatest(a.next_ad_at, t.closed_at + interval '45 seconds');
      ELSE
        t.verified_at := coalesce(t.verified_at, v_now); t.event_id := p_event_id;
      END IF;
      IF t.closed_at IS NOT NULL AND t.verified_at IS NOT NULL THEN
        t.settled_at := v_now;
        -- The provider confirmation also establishes a trusted lower bound
        -- for the inter-ad interval if a modified client reports an early close.
        a.next_ad_at := greatest(a.next_ad_at, t.verified_at + interval '45 seconds');
        IF a.ads_completed = 4 THEN
          UPDATE public.profiles SET credits_balance = credits_balance + 1 WHERE id = p_user_id RETURNING credits_balance INTO v_balance;
          a.ads_completed := 0; a.cooldown_until := v_now + interval '15 minutes'; v_granted := true;
        ELSE a.ads_completed := a.ads_completed + 1; END IF;
      END IF;
      UPDATE public.free_ad_attempts SET closed_at=t.closed_at, verified_at=t.verified_at,
        settled_at=t.settled_at, cancelled_at=t.cancelled_at, event_id=t.event_id WHERE id=t.id;
    END IF;
  ELSIF p_action = 'provider_open' THEN
    IF a.tier NOT IN (1,2,3) OR a.tier IS NULL THEN RAISE EXCEPTION 'Offer rewards unavailable'; END IF;
    IF a.last_provider_open_at > v_now - interval '5 seconds' THEN RAISE EXCEPTION 'Please wait before opening rewards again'; END IF;
    a.last_provider_open_at := v_now;
  ELSIF p_action <> 'status' THEN RAISE EXCEPTION 'Unknown reward action';
  END IF;
  UPDATE public.free_reward_accounts SET ads_completed=a.ads_completed, next_ad_at=a.next_ad_at,
    cooldown_until=a.cooldown_until, country_code=a.country_code, tier=a.tier,
    geo_checked_at=a.geo_checked_at, last_provider_open_at=a.last_provider_open_at WHERE user_id=p_user_id;
  SELECT * INTO t FROM public.free_ad_attempts WHERE user_id=p_user_id AND settled_at IS NULL AND cancelled_at IS NULL;
  RETURN jsonb_build_object('adsCompleted', a.ads_completed, 'nextAdAt', CASE WHEN a.next_ad_at > v_now THEN a.next_ad_at END,
    'cooldownUntil', CASE WHEN a.cooldown_until > v_now THEN a.cooldown_until END,
    'country', a.country_code, 'tier', a.tier, 'serverNow', clock_timestamp(), 'balance', v_balance,
    'offerMicros', a.offer_micros, 'attemptId', t.id, 'attemptClosed', t.closed_at IS NOT NULL,
    'attemptExpiresAt', CASE WHEN t.id IS NOT NULL THEN t.created_at + interval '10 minutes' END, 'granted', v_granted);
END;
$$;
REVOKE ALL ON FUNCTION public.free_reward_ad_action(uuid,text,uuid,text,text,text,int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.free_reward_ad_action(uuid,text,uuid,text,text,text,int) TO service_role;

