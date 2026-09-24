-- Run the daily R2 cleanup at 03:00 Malaysia time (19:00 UTC).
DO $reschedule$
DECLARE
  cleanup_job_id bigint;
BEGIN
  SELECT jobid
  INTO cleanup_job_id
  FROM cron.job
  WHERE jobname = 'cleanup-r2-expired-videos';

  IF cleanup_job_id IS NOT NULL THEN
    PERFORM cron.alter_job(cleanup_job_id, schedule := '0 19 * * *');
  END IF;
END;
$reschedule$;
