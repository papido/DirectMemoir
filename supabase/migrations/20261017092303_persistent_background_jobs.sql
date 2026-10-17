-- Private input is kept separate from the columns exposed to the app.
CREATE TABLE public.background_jobs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES public.story_rooms(id) ON DELETE CASCADE,
  movie_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('story', 'intro', 'outro', 'scene', 'stitch')),
  scene_index integer NOT NULL DEFAULT 0 CHECK (scene_index BETWEEN 0 AND 6),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  message text NOT NULL DEFAULT 'Waiting to start…',
  payload jsonb NOT NULL,
  result jsonb,
  runner_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE UNIQUE INDEX background_jobs_one_active_target
  ON public.background_jobs(room_id, movie_id, kind, scene_index)
  WHERE status IN ('queued', 'running');
CREATE INDEX background_jobs_owner_room_time ON public.background_jobs(user_id, room_id, created_at DESC);
CREATE INDEX background_jobs_active_owner_time ON public.background_jobs(user_id, created_at)
  WHERE status IN ('queued', 'running');
ALTER TABLE public.background_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.background_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, user_id, room_id, movie_id, kind, scene_index, status, message, result, created_at, updated_at, completed_at)
  ON public.background_jobs TO authenticated;
GRANT ALL ON public.background_jobs TO service_role;
CREATE POLICY "Owners can read their background jobs" ON public.background_jobs
  FOR SELECT TO authenticated USING (
    user_id = (SELECT auth.uid())
    AND moderation_private.room_available(room_id, (SELECT auth.uid()))
    AND moderation_private.is_crew_member(room_id)
  );

-- The Edge Function checks membership/moderation; only its service client can enqueue.
-- Serialize per actor to enforce the active-job limit even for concurrent requests.
CREATE FUNCTION public.enqueue_background_job(p_id uuid, p_user_id uuid, p_room_id uuid,
  p_movie_id text, p_kind text, p_scene_index integer, p_payload jsonb)
RETURNS public.background_jobs LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_job public.background_jobs%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_room_id::text || ':' || p_movie_id, 0));
  UPDATE public.background_jobs SET status = 'failed', message = 'Processing stopped before finishing. Please retry.',
    completed_at = now(), updated_at = now()
    WHERE user_id = p_user_id AND status IN ('queued', 'running') AND created_at < now() - interval '1 hour';
  SELECT * INTO v_job FROM public.background_jobs WHERE id = p_id;
  IF FOUND THEN
    IF v_job.user_id <> p_user_id OR v_job.room_id <> p_room_id OR v_job.movie_id <> p_movie_id
      OR v_job.kind <> p_kind OR v_job.scene_index <> p_scene_index THEN
      RAISE EXCEPTION 'Request does not match the original job';
    END IF;
    RETURN v_job;
  END IF;
  IF p_kind IN ('intro', 'outro') THEN
    SELECT * INTO v_job FROM public.background_jobs WHERE room_id = p_room_id AND movie_id = p_movie_id
      AND kind = 'story' AND status IN ('queued', 'running');
    IF FOUND THEN
      IF v_job.user_id <> p_user_id THEN RAISE EXCEPTION 'Movie setup is still generating these pictures'; END IF;
      RETURN v_job;
    END IF;
  END IF;
  IF p_kind = 'story' AND EXISTS (
    SELECT 1 FROM public.background_jobs WHERE room_id = p_room_id AND movie_id = p_movie_id
      AND kind IN ('intro', 'outro') AND status IN ('queued', 'running')
  ) THEN
    RAISE EXCEPTION 'A picture is still being generated for this movie';
  END IF;
  SELECT * INTO v_job FROM public.background_jobs
    WHERE room_id = p_room_id AND movie_id = p_movie_id AND kind = p_kind AND scene_index = p_scene_index
      AND status IN ('queued', 'running');
  IF FOUND THEN
    IF v_job.user_id <> p_user_id THEN RAISE EXCEPTION 'A crew member is already processing this item'; END IF;
    RETURN v_job;
  END IF;
  IF (SELECT count(*) FROM public.background_jobs WHERE user_id = p_user_id AND status IN ('queued', 'running')) >= 6 THEN
    RAISE EXCEPTION 'Wait for one of your current jobs to finish';
  END IF;
  INSERT INTO public.background_jobs(id, user_id, room_id, movie_id, kind, scene_index, payload)
    VALUES (p_id, p_user_id, p_room_id, p_movie_id, p_kind, p_scene_index, p_payload)
    RETURNING * INTO v_job;
  RETURN v_job;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_background_job(uuid, uuid, uuid, text, text, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_background_job(uuid, uuid, uuid, text, text, integer, jsonb) TO service_role;

-- Modal retries use the same runner ID. Other dispatches cannot execute the job twice.
CREATE FUNCTION public.claim_background_job(p_id uuid, p_runner_id uuid)
RETURNS SETOF public.background_jobs LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  UPDATE public.background_jobs SET status = 'running', runner_id = p_runner_id, updated_at = now()
    WHERE id = p_id AND (status = 'queued' OR (status = 'running' AND runner_id = p_runner_id))
    RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.claim_background_job(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_background_job(uuid, uuid) TO service_role;

-- Additional movies previously saved their final-cut metadata only on the device.
ALTER TABLE public.micro_scene_stories ADD COLUMN final_cut jsonb;

CREATE FUNCTION moderation_private.protect_movie_final_cut()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.final_cut IS NOT NULL)
    OR (TG_OP = 'UPDATE' AND NEW.final_cut IS DISTINCT FROM OLD.final_cut) THEN
    IF current_user NOT IN ('service_role', 'postgres') THEN
      RAISE EXCEPTION 'Final cuts can only be saved by the media worker';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.final_cut = '{}'::jsonb THEN
    UPDATE public.background_jobs SET status = 'failed', result = NULL, payload = '{}'::jsonb,
      message = 'This media has been removed.', updated_at = now(), completed_at = now()
      WHERE room_id = NEW.room_id AND movie_id = NEW.movie_id
        AND (status = 'succeeded' OR kind = 'stitch');
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION moderation_private.protect_movie_final_cut() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_movie_final_cut BEFORE INSERT OR UPDATE OF final_cut ON public.micro_scene_stories
  FOR EACH ROW EXECUTE FUNCTION moderation_private.protect_movie_final_cut();

-- Reconcile lost workers and bound the lifetime of saved job inputs/results.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('expire-background-jobs', '*/5 * * * *', $job$
      UPDATE public.background_jobs SET status = 'failed', message = 'Processing stopped before finishing. Please retry.',
        updated_at = now(), completed_at = now()
        WHERE status IN ('queued', 'running') AND created_at < now() - interval '1 hour';
      DELETE FROM public.background_jobs WHERE status IN ('succeeded', 'failed') AND completed_at < now() - interval '7 days';
    $job$);
  END IF;
END $$;
