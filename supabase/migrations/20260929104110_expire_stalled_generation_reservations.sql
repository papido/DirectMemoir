-- A hosted Edge Function worker cannot run for ten minutes. If it disappears
-- before settling a render, the next status poll refunds the abandoned job.
CREATE OR REPLACE FUNCTION public.reserve_generation(
  p_request_id uuid,
  p_user_id uuid,
  p_room_id uuid,
  p_cost int
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limits public.generation_limits%ROWTYPE;
  v_job public.generation_jobs%ROWTYPE;
  v_balance int;
BEGIN
  SELECT * INTO STRICT v_limits
  FROM public.generation_limits
  WHERE id
  FOR UPDATE;

  WITH stale AS (
    UPDATE public.generation_jobs
    SET status = 'refunded',
        response = jsonb_build_object(
          'code', 'generation_timeout_refunded',
          'error', CASE
            WHEN cost > 0 THEN 'Video generation timed out. Your credit was refunded. Please try again.'
            ELSE 'Video generation timed out. Please try again.'
          END
        )
    WHERE status = 'reserved'
      AND created_at < now() - interval '10 minutes'
    RETURNING user_id, cost
  ), refunds AS (
    SELECT user_id, sum(cost)::int AS credits
    FROM stale
    WHERE user_id IS NOT NULL
    GROUP BY user_id
  )
  UPDATE public.profiles AS p
  SET credits_balance = p.credits_balance + r.credits
  FROM refunds AS r
  WHERE p.id = r.user_id;

  SELECT * INTO v_job
  FROM public.generation_jobs
  WHERE id = p_request_id;
  IF FOUND THEN
    IF v_job.user_id IS DISTINCT FROM p_user_id
       OR v_job.room_id <> p_room_id
       OR v_job.cost <> p_cost THEN
      RAISE EXCEPTION 'Request ID already used';
    END IF;
    RETURN jsonb_build_object(
      'accepted', false,
      'status', v_job.status,
      'response', v_job.response
    );
  END IF;

  IF p_cost NOT IN (0, 1) OR p_cost IS NULL THEN
    RAISE EXCEPTION 'Invalid cost';
  END IF;
  IF (SELECT count(*) FROM public.generation_jobs
      WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') >= v_limits.daily_requests
     OR (SELECT count(*) FROM public.generation_jobs
         WHERE user_id = p_user_id AND created_at > now() - interval '1 hour') >= v_limits.hourly_requests_per_user
     OR EXISTS (SELECT 1 FROM public.generation_jobs
                WHERE user_id = p_user_id AND status = 'reserved') THEN
    RETURN jsonb_build_object('accepted', false, 'status', 'rate_limited');
  END IF;

  SELECT credits_balance INTO STRICT v_balance
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF v_balance < p_cost THEN
    RETURN jsonb_build_object('accepted', false, 'status', 'insufficient_credits');
  END IF;

  UPDATE public.profiles
  SET credits_balance = credits_balance - p_cost
  WHERE id = p_user_id;
  INSERT INTO public.generation_jobs(id, user_id, room_id, cost)
  VALUES (p_request_id, p_user_id, p_room_id, p_cost);
  RETURN jsonb_build_object('accepted', true);
END;
$$;
