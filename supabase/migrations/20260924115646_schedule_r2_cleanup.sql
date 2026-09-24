-- Invoke the R2-aware cleanup Edge Function once a day at 03:00 UTC.
-- Store r2_cleanup_cron_token and r2_cleanup_anon_key in Supabase Vault
-- before applying this migration. The private token is also an Edge secret.
-- Vault values are read at execution time and never embedded in cron.job.

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $schedule$
BEGIN
  IF EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'r2_cleanup_cron_token')
     AND EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'r2_cleanup_anon_key') THEN
    PERFORM cron.schedule(
      'cleanup-r2-expired-videos',
      '0 3 * * *',
      $job$
        WITH credentials AS (
          SELECT
            (SELECT decrypted_secret FROM vault.decrypted_secrets
             WHERE name = 'r2_cleanup_cron_token') AS cron_token,
            (SELECT decrypted_secret FROM vault.decrypted_secrets
             WHERE name = 'r2_cleanup_anon_key') AS anon_key
        )
        SELECT net.http_post(
          url := 'https://xglkynabkhbusmgsnnga.supabase.co/functions/v1/cleanup-expired-videos',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'apikey', anon_key,
            'x-cleanup-token', cron_token
          ),
          body := '{}'::jsonb,
          timeout_milliseconds := 120000
        )
        FROM credentials;
      $job$
    );
  ELSE
    RAISE NOTICE 'Cleanup Vault secrets are absent; daily R2 cleanup was not scheduled';
  END IF;
END;
$schedule$;
