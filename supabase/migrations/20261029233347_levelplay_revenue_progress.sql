-- New reservations earn progress from reconciled provider reports. Old reservations
-- keep the reward promised when they were started.
ALTER TABLE public.levelplay_reward_attempts
  ADD COLUMN reward_mode text NOT NULL DEFAULT 'fixed' CHECK (reward_mode IN ('fixed','revenue')),
  ADD COLUMN revenue_settled_at timestamptz,
  ADD COLUMN revenue_nanos bigint CHECK (revenue_nanos >= 0),
  ADD COLUMN revenue_report_id text UNIQUE,
  ADD COLUMN impression_analytics jsonb;

CREATE TABLE public.levelplay_revenue_wallets (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  progress_nanos bigint NOT NULL DEFAULT 0 CHECK (progress_nanos >= 0 AND progress_nanos < 130000000)
);
ALTER TABLE public.levelplay_revenue_wallets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.levelplay_revenue_wallets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.levelplay_revenue_wallets TO service_role;

CREATE OR REPLACE FUNCTION public.levelplay_reward_action(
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
    INSERT INTO public.levelplay_reward_attempts(user_id,app_key,ad_unit_id,placement,reward_day,reward_mode)
      VALUES(p_user_id,p_app_key,p_ad_unit_id,p_placement,v_day,
        CASE WHEN p_ad_network='revenue-v2' THEN 'revenue' ELSE 'fixed' END) RETURNING * INTO t;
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
        -- Earlier reservations retain the one-credit promise displayed to users.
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
    WHERE user_id=p_user_id AND rewarded_at IS NULL AND cancelled_at IS NULL
      AND created_at > v_now - interval '10 minutes'
    ORDER BY created_at DESC LIMIT 1;
  RETURN jsonb_build_object('balance',v_balance,'serverNow',clock_timestamp(),
    'adDailyLimit',3,'adRemaining',greatest(0,3-v_used),
    'adResetsAt',((v_day+1)::timestamp AT TIME ZONE 'UTC'),
    'adPendingId',v_pending.id,'adPendingUntil',v_pending.created_at+interval '10 minutes',
    'adRevenueNanos',coalesce((SELECT progress_nanos FROM public.levelplay_revenue_wallets WHERE user_id=p_user_id),0),
    'adRevenuePending',(SELECT count(*) FROM public.levelplay_reward_attempts WHERE user_id=p_user_id AND reward_mode='revenue' AND rewarded_at IS NOT NULL AND revenue_settled_at IS NULL),
    'adAttemptId',CASE WHEN p_action='start' THEN t.id END,
    'granted',v_granted,'duplicate',v_duplicate);
END;
$$;
REVOKE ALL ON FUNCTION public.levelplay_reward_action(uuid,text,uuid,text,text,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.levelplay_reward_action(uuid,text,uuid,text,text,text,text,text,text) TO service_role;

-- Only the server report importer can settle a matched impression. The report
-- identifier and attempt are unique so retries never award progress twice.
CREATE FUNCTION public.settle_levelplay_revenue(p_attempt_id uuid, p_report_id text, p_revenue_nanos bigint)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE t public.levelplay_reward_attempts%ROWTYPE; v_owner uuid; v_progress bigint; v_credits bigint; v_balance int;
BEGIN
  IF p_report_id IS NULL OR p_report_id !~ '^[a-f0-9]{64}$' OR p_revenue_nanos IS NULL OR p_revenue_nanos < 0 OR p_revenue_nanos > 10000000000 THEN
    RAISE EXCEPTION 'Invalid revenue report entry';
  END IF;
  SELECT user_id INTO STRICT v_owner FROM public.levelplay_reward_attempts WHERE id=p_attempt_id;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'Account no longer exists'; END IF;
  SELECT credits_balance INTO STRICT v_balance FROM public.profiles WHERE id=v_owner FOR UPDATE;
  SELECT * INTO STRICT t FROM public.levelplay_reward_attempts WHERE id=p_attempt_id AND user_id=v_owner FOR UPDATE;
  IF t.reward_mode <> 'revenue' OR t.rewarded_at IS NULL OR t.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ad completion is not eligible for revenue progress';
  END IF;
  IF t.revenue_settled_at IS NOT NULL THEN
    IF t.revenue_report_id IS DISTINCT FROM p_report_id OR t.revenue_nanos IS DISTINCT FROM p_revenue_nanos THEN
      RAISE EXCEPTION 'Ad revenue already settled with different report data';
    END IF;
    RETURN jsonb_build_object('duplicate',true,'balance',v_balance);
  END IF;
  INSERT INTO public.levelplay_revenue_wallets(user_id) VALUES(v_owner) ON CONFLICT DO NOTHING;
  SELECT progress_nanos INTO STRICT v_progress FROM public.levelplay_revenue_wallets WHERE user_id=v_owner FOR UPDATE;
  v_progress := v_progress + p_revenue_nanos;
  v_credits := v_progress / 130000000;
  v_progress := v_progress % 130000000;
  UPDATE public.levelplay_reward_attempts SET revenue_report_id=p_report_id,revenue_nanos=p_revenue_nanos,
    revenue_settled_at=clock_timestamp() WHERE id=t.id;
  UPDATE public.levelplay_revenue_wallets SET progress_nanos=v_progress WHERE user_id=v_owner;
  IF v_credits > 0 THEN
    UPDATE public.profiles SET credits_balance=credits_balance+v_credits WHERE id=v_owner RETURNING credits_balance INTO v_balance;
  END IF;
  RETURN jsonb_build_object('duplicate',false,'balance',v_balance,'credits',v_credits,'progressNanos',v_progress);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_levelplay_revenue(uuid,text,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_levelplay_revenue(uuid,text,bigint) TO service_role;

-- This is client telemetry for diagnostics, never evidence for credit grants.
CREATE FUNCTION public.record_levelplay_impression(p_user_id uuid, p_attempt_id uuid, p_data jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.levelplay_reward_attempts SET impression_analytics=p_data
    WHERE id=p_attempt_id AND user_id=p_user_id AND reward_mode='revenue' AND impression_analytics IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ad impression could not be recorded'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.record_levelplay_impression(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_levelplay_impression(uuid,uuid,jsonb) TO service_role;

-- Daily retry window covers late completion callbacks and the report's 14-day
-- availability. Vault secrets are read only at execution, so the schedule is
-- inert until the operator supplies the private job token and public API key.
DO $schedule$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname='pg_cron')
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname='pg_net') THEN
    PERFORM cron.schedule('levelplay-revenue-reconciliation', '30 10 * * *', $job$
      WITH credentials AS (
        SELECT (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='levelplay_revenue_cron_token') AS token,
               (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='levelplay_revenue_anon_key') AS anon_key
      )
      SELECT net.http_post(
        url := 'https://xglkynabkhbusmgsnnga.supabase.co/functions/v1/levelplay-revenue-sync',
        headers := jsonb_build_object('Content-Type','application/json','apikey',anon_key,'x-revenue-job-token',token),
        body := jsonb_build_object('ageDays',age,'platform',platform),
        timeout_milliseconds := 120000
      ) FROM credentials CROSS JOIN generate_series(4,13) AS age
        CROSS JOIN (VALUES ('IOS'),('ANDROID')) AS platforms(platform)
        WHERE token IS NOT NULL AND anon_key IS NOT NULL;
    $job$);
  END IF;
END;
$schedule$;
