-- Anonymous Auth supplies a real identity; device IDs are an additional signal only.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_device text := nullif(new.raw_user_meta_data->>'device_id', '');
  v_credits int := 2;
BEGIN
  IF new.is_anonymous AND v_device IS NULL THEN
    RAISE EXCEPTION 'Guest device identifier required';
  END IF;
  -- Old local-only guests have no trustworthy server spend history. Start them
  -- at zero so upgrading the app cannot quietly refill spent trial credits.
  IF new.is_anonymous AND new.raw_user_meta_data->>'legacy_guest' = 'true' THEN
    v_credits := 0;
  END IF;
  IF v_device IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_device, 0));
    IF EXISTS(SELECT 1 FROM public.device_welcome_claims WHERE device_id=v_device) THEN
      v_credits := 0;
    END IF;
    INSERT INTO public.device_welcome_claims(device_id,user_id,credits_remaining)
    VALUES(v_device,new.id,v_credits) ON CONFLICT(device_id) DO NOTHING;
  END IF;
  INSERT INTO public.profiles(id,username,avatar_url,credits_balance,device_id)
  VALUES(new.id, coalesce(nullif(new.raw_user_meta_data->>'username',''), 'Director_'||new.id::text),
    new.raw_user_meta_data->>'avatar_url', v_credits, v_device)
  ON CONFLICT(id) DO NOTHING;
  RETURN new;
END;
$$;

-- Never recreate profiles or trust local balances during sync.
CREATE OR REPLACE FUNCTION public.claim_or_sync_device_credits(p_device_id text,p_user_id uuid,p_local_credits int DEFAULT 0)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_balance int;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  SELECT credits_balance INTO STRICT v_balance FROM public.profiles WHERE id=p_user_id;
  RETURN v_balance;
END;
$$;

-- Close ways to mint credits through direct profile writes or the old refund RPC.
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT UPDATE(username,avatar_url) ON public.profiles TO authenticated;
REVOKE ALL ON FUNCTION public.grant_purchased_credits(text,int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_purchased_credits(text,int) TO service_role;
REVOKE INSERT, UPDATE, DELETE ON public.device_welcome_claims FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.referral_rewards FROM PUBLIC, anon, authenticated;

-- Referral rewards cannot be used to refill guest trials or award arbitrary amounts.
CREATE OR REPLACE FUNCTION public.claim_referral_reward(p_host_id uuid,p_invitee_id uuid,p_room_id uuid,p_credits int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_inserted uuid;
BEGIN
  IF auth.uid() IS DISTINCT FROM p_invitee_id OR auth.uid() IS NULL
    OR p_host_id=p_invitee_id OR p_credits IS DISTINCT FROM 1
    OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_invitee_id AND NOT is_anonymous)
    OR NOT EXISTS(SELECT 1 FROM public.story_rooms WHERE id=p_room_id AND created_by=p_host_id)
    OR NOT EXISTS(SELECT 1 FROM public.room_members WHERE room_id=p_room_id AND user_id=p_invitee_id) THEN
    RETURN jsonb_build_object('success',false,'rewarded',false);
  END IF;
  INSERT INTO public.referral_rewards(host_id,invitee_id,room_id,credits_awarded)
  VALUES(p_host_id,p_invitee_id,p_room_id,1) ON CONFLICT(invitee_id,room_id) DO NOTHING RETURNING id INTO v_inserted;
  IF v_inserted IS NOT NULL THEN
    UPDATE public.profiles SET credits_balance=credits_balance+1 WHERE id=p_host_id;
  END IF;
  RETURN jsonb_build_object('success',true,'rewarded',v_inserted IS NOT NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_referral_reward(uuid,uuid,uuid,int) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.claim_referral_reward(uuid,uuid,uuid,int) TO authenticated;

-- Existing watermark spending must be bound to the caller as well.
CREATE OR REPLACE FUNCTION public.deduct_film_credit(p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  UPDATE public.profiles SET credits_balance=credits_balance-1 WHERE id=p_user_id AND credits_balance>0;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.deduct_film_credit(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.deduct_film_credit(uuid) TO authenticated;

CREATE TABLE public.generation_limits (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  daily_requests int NOT NULL DEFAULT 100 CHECK(daily_requests>0),
  hourly_requests_per_user int NOT NULL DEFAULT 10 CHECK(hourly_requests_per_user>0)
);
INSERT INTO public.generation_limits(id) VALUES(true);
ALTER TABLE public.generation_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.generation_limits FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.generation_limits TO service_role;
CREATE TABLE public.generation_jobs (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  room_id uuid NOT NULL,
  cost int NOT NULL CHECK(cost IN (0,1)),
  status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','succeeded','refunded')),
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX generation_jobs_user_time ON public.generation_jobs(user_id,created_at);
CREATE INDEX generation_jobs_time ON public.generation_jobs(created_at);
ALTER TABLE public.generation_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.generation_jobs FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.generation_jobs TO service_role;

CREATE FUNCTION public.reserve_generation(p_request_id uuid,p_user_id uuid,p_room_id uuid,p_cost int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_limits public.generation_limits%ROWTYPE; v_job public.generation_jobs%ROWTYPE; v_balance int;
BEGIN
  -- Serialize admission across workers so concurrency cannot exceed the daily cap.
  SELECT * INTO STRICT v_limits FROM public.generation_limits WHERE id FOR UPDATE;

  -- A killed worker cannot settle its reservation. Recover it after two hours so
  -- the user is not locked out forever; the global lock prevents double refunds.
  WITH stale AS (
    UPDATE public.generation_jobs
    SET status='refunded', response=jsonb_build_object('error','Generation timed out and was refunded')
    WHERE status='reserved' AND created_at < now()-interval '2 hours'
    RETURNING user_id,cost
  ), refunds AS (
    SELECT user_id,sum(cost)::int AS credits FROM stale WHERE user_id IS NOT NULL GROUP BY user_id
  )
  UPDATE public.profiles p SET credits_balance=p.credits_balance+r.credits
  FROM refunds r WHERE p.id=r.user_id;

  SELECT * INTO v_job FROM public.generation_jobs WHERE id=p_request_id;
  IF FOUND THEN
    IF v_job.user_id IS DISTINCT FROM p_user_id OR v_job.room_id <> p_room_id OR v_job.cost <> p_cost THEN
      RAISE EXCEPTION 'Request ID already used';
    END IF;
    RETURN jsonb_build_object('accepted',false,'status',v_job.status,'response',v_job.response);
  END IF;
  IF p_cost NOT IN(0,1) OR p_cost IS NULL THEN RAISE EXCEPTION 'Invalid cost'; END IF;
  IF (SELECT count(*) FROM public.generation_jobs WHERE created_at >= date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') >= v_limits.daily_requests
    OR (SELECT count(*) FROM public.generation_jobs WHERE user_id=p_user_id AND created_at>now()-interval '1 hour') >= v_limits.hourly_requests_per_user
    OR EXISTS(SELECT 1 FROM public.generation_jobs WHERE user_id=p_user_id AND status='reserved') THEN
    RETURN jsonb_build_object('accepted',false,'status','rate_limited');
  END IF;
  SELECT credits_balance INTO STRICT v_balance FROM public.profiles WHERE id=p_user_id FOR UPDATE;
  IF v_balance<p_cost THEN RETURN jsonb_build_object('accepted',false,'status','insufficient_credits'); END IF;
  UPDATE public.profiles SET credits_balance=credits_balance-p_cost WHERE id=p_user_id;
  INSERT INTO public.generation_jobs(id,user_id,room_id,cost) VALUES(p_request_id,p_user_id,p_room_id,p_cost);
  RETURN jsonb_build_object('accepted',true);
END;
$$;
CREATE FUNCTION public.settle_generation(p_request_id uuid,p_success boolean,p_response jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_job public.generation_jobs%ROWTYPE;
BEGIN
  SELECT * INTO STRICT v_job FROM public.generation_jobs WHERE id=p_request_id FOR UPDATE;
  IF v_job.status <> 'reserved' THEN RETURN; END IF;
  IF NOT p_success THEN
    UPDATE public.profiles SET credits_balance=credits_balance+v_job.cost WHERE id=v_job.user_id;
  END IF;
  UPDATE public.generation_jobs SET status=CASE WHEN p_success THEN 'succeeded' ELSE 'refunded' END,
    response=p_response WHERE id=p_request_id;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_generation(uuid,uuid,uuid,int) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.settle_generation(uuid,boolean,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_generation(uuid,uuid,uuid,int) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_generation(uuid,boolean,jsonb) TO service_role;

CREATE POLICY "Profile changes stay with owner" ON public.profiles AS RESTRICTIVE
  FOR UPDATE TO authenticated USING(id=(SELECT auth.uid())) WITH CHECK(id=(SELECT auth.uid()));

-- Older migrations opened room writes to every Data API caller. The generation
-- endpoint relies on room membership, so ownership and joins must be credible.
REVOKE INSERT,UPDATE,DELETE ON public.story_rooms FROM PUBLIC,anon;
REVOKE INSERT,UPDATE,DELETE ON public.room_members FROM PUBLIC,anon;
REVOKE INSERT,UPDATE,DELETE ON public.story_turns FROM PUBLIC,anon;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.story_rooms TO authenticated;
GRANT SELECT,INSERT,DELETE ON public.room_members TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.story_turns TO authenticated;
CREATE POLICY "Room creator is caller" ON public.story_rooms AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK(created_by=(SELECT auth.uid()));
CREATE POLICY "Room writers are members" ON public.story_rooms AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING(created_by=(SELECT auth.uid()) OR EXISTS(
    SELECT 1 FROM public.room_members m WHERE m.room_id=id AND m.user_id=(SELECT auth.uid())))
  WITH CHECK(created_by=(SELECT auth.uid()) OR EXISTS(
    SELECT 1 FROM public.room_members m WHERE m.room_id=id AND m.user_id=(SELECT auth.uid())));

CREATE FUNCTION public.prevent_room_owner_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Account deletion may clear the creator, but members cannot claim it.
  IF NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Room creator cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER preserve_room_creator BEFORE UPDATE ON public.story_rooms
  FOR EACH ROW EXECUTE FUNCTION public.prevent_room_owner_change();
CREATE POLICY "Only room creator deletes room" ON public.story_rooms AS RESTRICTIVE
  FOR DELETE TO authenticated USING(created_by=(SELECT auth.uid()));
CREATE POLICY "Members join themselves" ON public.room_members AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK(user_id=(SELECT auth.uid()) AND EXISTS(
    SELECT 1 FROM public.story_rooms r WHERE r.id=room_id AND r.status='lobby'));
CREATE POLICY "Members leave themselves" ON public.room_members AS RESTRICTIVE
  FOR DELETE TO authenticated USING(user_id=(SELECT auth.uid()));

-- Old SECURITY DEFINER room RPCs accepted arbitrary IDs from the anon key.
REVOKE ALL ON FUNCTION public.create_room_v2(text,text,int,text,uuid,text,text,text[],text,text,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_room_v2(text,text,int,text,uuid,text,text,text[],text,text,text,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.join_room_v2(text,uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.join_room_v2(text,uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_room_v2(p_room_id uuid,p_user_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.story_rooms WHERE id=p_room_id AND created_by=auth.uid()) THEN
    RAISE EXCEPTION 'Only the room creator can delete this room';
  END IF;
  DELETE FROM public.story_turns WHERE room_id=p_room_id;
  DELETE FROM public.room_members WHERE room_id=p_room_id;
  DELETE FROM public.story_rooms WHERE id=p_room_id;
  RETURN jsonb_build_object('success',true,'room_id',p_room_id);
END;
$$;
REVOKE ALL ON FUNCTION public.delete_room_v2(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.delete_room_v2(uuid,uuid) TO authenticated;
