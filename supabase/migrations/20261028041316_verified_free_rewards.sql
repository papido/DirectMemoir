-- All mutations are service-role only, after Edge Functions authenticate the
-- account or verify a provider callback. Device memory is never a credit source.
CREATE TABLE public.free_reward_accounts (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  ads_completed int NOT NULL DEFAULT 0 CHECK (ads_completed BETWEEN 0 AND 4),
  next_ad_at timestamptz NOT NULL DEFAULT '-infinity',
  cooldown_until timestamptz NOT NULL DEFAULT '-infinity',
  offer_micros bigint NOT NULL DEFAULT 0,
  country_code text,
  tier int CHECK (tier BETWEEN 1 AND 3),
  geo_checked_at timestamptz,
  last_provider_open_at timestamptz
);
CREATE TABLE public.free_ad_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ad_unit_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  closed_at timestamptz,
  verified_at timestamptz,
  settled_at timestamptz,
  cancelled_at timestamptz,
  event_id text UNIQUE
);
CREATE INDEX free_ad_attempts_user_idx ON public.free_ad_attempts(user_id);
CREATE UNIQUE INDEX free_ad_attempts_one_active_idx ON public.free_ad_attempts(user_id)
  WHERE settled_at IS NULL AND cancelled_at IS NULL;
-- Preserve event tombstones after account deletion to prevent replay.
CREATE TABLE public.free_offer_events (
  provider text NOT NULL CHECK (provider IN ('cpx', 'torox')),
  event_id text NOT NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  amount_micros bigint NOT NULL,
  reversed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (provider, event_id)
);
CREATE INDEX free_offer_events_user_idx ON public.free_offer_events(user_id);
ALTER TABLE public.free_reward_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.free_ad_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.free_offer_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.free_reward_accounts, public.free_ad_attempts, public.free_offer_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.free_reward_accounts, public.free_ad_attempts, public.free_offer_events TO service_role;

-- Row locks always follow profile -> account -> attempt/event order.
-- No SECURITY DEFINER: these APIs run with the authenticated service role.
CREATE FUNCTION public.free_reward_ad_action(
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
    IF a.tier IS DISTINCT FROM 1 OR a.geo_checked_at < v_now - interval '5 minutes' OR a.geo_checked_at IS NULL THEN
      RAISE EXCEPTION 'Location verification required';
    END IF;
    IF a.cooldown_until > v_now OR a.next_ad_at > v_now THEN RAISE EXCEPTION 'Please wait for the reward timer'; END IF;
    IF coalesce(p_ad_unit_id, '') = '' THEN RAISE EXCEPTION 'Ad unit required'; END IF;
    -- Abandoned attempts cannot permanently lock an account. Ten minutes also
    -- allows MAX callbacks (which may be delayed by minutes) to arrive.
    UPDATE public.free_ad_attempts SET cancelled_at = v_now
      WHERE user_id = p_user_id AND settled_at IS NULL AND cancelled_at IS NULL
        AND created_at < v_now - interval '10 minutes';
    IF EXISTS (SELECT 1 FROM public.free_ad_attempts WHERE user_id = p_user_id
      AND settled_at IS NULL AND cancelled_at IS NULL) THEN RAISE EXCEPTION 'Previous ad is awaiting verification'; END IF;
    INSERT INTO public.free_ad_attempts(user_id, ad_unit_id) VALUES (p_user_id, p_ad_unit_id) RETURNING * INTO t;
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
    IF a.tier NOT IN (2,3) OR a.tier IS NULL THEN RAISE EXCEPTION 'Offer rewards unavailable'; END IF;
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

CREATE FUNCTION public.free_reward_offer_callback(
  p_provider text, p_event_id text, p_user_id uuid, p_amount_micros bigint, p_reversal boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_balance int;
  v_wallet bigint;
  v_delta bigint := 0;
  v_amount bigint;
  e public.free_offer_events%ROWTYPE;
BEGIN
  IF p_provider NOT IN ('cpx','torox') OR coalesce(p_event_id,'') = ''
    OR p_amount_micros IS NULL OR abs(p_amount_micros) > 100000000000 THEN RAISE EXCEPTION 'Invalid reward'; END IF;
  SELECT credits_balance INTO STRICT v_balance FROM public.profiles WHERE id=p_user_id FOR UPDATE;
  INSERT INTO public.free_reward_accounts(user_id) VALUES (p_user_id) ON CONFLICT DO NOTHING;
  SELECT offer_micros INTO v_wallet FROM public.free_reward_accounts WHERE user_id=p_user_id FOR UPDATE;
  SELECT * INTO e FROM public.free_offer_events WHERE provider=p_provider AND event_id=p_event_id FOR UPDATE;
  IF FOUND THEN
    IF e.user_id IS DISTINCT FROM p_user_id THEN RAISE EXCEPTION 'Reward owner mismatch'; END IF;
    IF NOT p_reversal OR e.reversed THEN RETURN jsonb_build_object('duplicate',true); END IF;
    -- CPX reverses the original transaction ID. Never trust a replacement amount.
    v_amount := -e.amount_micros;
    UPDATE public.free_offer_events SET reversed=true WHERE provider=p_provider AND event_id=p_event_id;
  ELSE
    -- CPX reversal before completion creates a tombstone. Torox reversal IDs
    -- are separate events and carry a negative amount in their callback.
    v_amount := CASE WHEN p_provider='cpx' AND p_reversal THEN 0 ELSE p_amount_micros END;
    IF v_amount < 0 AND p_provider <> 'torox' THEN RAISE EXCEPTION 'Invalid negative reward'; END IF;
    INSERT INTO public.free_offer_events(provider,event_id,user_id,amount_micros,reversed)
      VALUES (p_provider,p_event_id,p_user_id,v_amount,p_reversal);
  END IF;
  v_wallet := v_wallet + v_amount;
  IF v_wallet >= 130000 THEN
    v_delta := v_wallet / 130000; v_wallet := v_wallet % 130000;
  ELSIF v_wallet < 0 THEN
    v_delta := -least(v_balance::bigint, (-v_wallet + 129999) / 130000);
    v_wallet := v_wallet - v_delta * 130000;
  END IF;
  UPDATE public.profiles SET credits_balance=credits_balance+v_delta::int WHERE id=p_user_id RETURNING credits_balance INTO v_balance;
  UPDATE public.free_reward_accounts SET offer_micros=v_wallet WHERE user_id=p_user_id;
  RETURN jsonb_build_object('credits',v_delta,'balance',v_balance,'offerMicros',v_wallet);
END;
$$;
REVOKE ALL ON FUNCTION public.free_reward_offer_callback(text,text,uuid,bigint,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.free_reward_offer_callback(text,text,uuid,bigint,boolean) TO service_role;
