# R2 production cutover

## Current status (24 September 2026)

The `media.recipeflow.top` custom domain is active. The R2-enabled Modal worker
and the `r2-upload-url`, `orchestrate-media`, `stitch-film`, and
`cleanup-expired-videos` Supabase Edge Functions are deployed. Supabase's
`R2_PUBLIC_URL` points to the custom domain. The updated mobile app still needs
a production release for new client uploads to use R2. Historical media
migration was stopped at the owner's request; see below. Daily R2 cleanup
runs at **03:00 Malaysia time (19:00 UTC)** through Supabase Cron. The first
manual invocation on 24 September 2026 returned HTTP 200 with no eligible
rooms to purge; the first automatic daily run has not happened yet.

Use `media.recipeflow.top` for the public R2 bucket. The privacy-policy site at
`recipeflow.top` is already hosted on Cloudflare Pages, so its existing root
domain stays attached to Pages. In the Cloudflare account that contains the
`recipeflow.top` zone and your media R2 bucket (the bucket named by
`R2_BUCKET_NAME` in Supabase), connect
`media.recipeflow.top` under **R2 → bucket → Settings → Custom Domains**. This
adds a DNS record for the media subdomain; do not replace the Pages record for
`recipeflow.top`. Wait
until the domain status is **Active** and verify it serves an existing test
object before changing `R2_PUBLIC_URL`.

The bucket is public through this domain, as the existing `story-media` bucket
was public. Anyone with a media URL can play that file. If films need private
access, add an authenticated delivery layer before enabling the public domain.

## Secrets and deployment order

1. Keep the existing R2 credentials in Supabase function secrets. Set
   `R2_PUBLIC_URL=https://media.recipeflow.top`. During migration, set
   `R2_LEGACY_PUBLIC_URL` to the current exact `https://...r2.dev` bucket URL;
   this lets restitch sign reads of scene URLs saved before cutover.
2. In Modal, create a Secret named `directmemoir-r2` with
   `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
   `R2_BUCKET_NAME`, and `R2_PUBLIC_URL=https://media.recipeflow.top`.
   The worker attaches this secret to all media functions. Keep the credentials
   in Modal Secrets, never in the app build or webhook body. If the original
   R2 secret access key is no longer available, create a new bucket-scoped R2
   API token for Modal; existing Supabase function secrets can stay as they are.
   For stitch authorization, set the same `MODAL_STITCH_SHARED_SECRET` in Modal
   and Supabase. Until that is configured, both services use their existing
   matching `R2_SECRET_ACCESS_KEY`. Deploy the updated worker and Edge Function
   together: the worker now rejects direct app calls to its stitch endpoint.
3. Deploy `serverless-gpu/ffmpeg_pipeline_worker.py` to Modal. Deploy the
   Supabase functions `r2-upload-url`, `orchestrate-media`, `stitch-film`, and
   `cleanup-expired-videos`. Release the updated mobile app after the functions
   and custom domain are live.
   Apply `20260925130000_limit_movie_restitches.sql` before deploying
   `orchestrate-media`, then deploy `delete-short-movie` as well. The old
   `stitch-film` endpoint now returns HTTP 410.
4. For browser builds, configure R2 bucket CORS to allow `PUT` with
   `Content-Type` from your web origin. Native iOS and Android uploads do not
   require browser CORS.
5. Verify one reference image, voice note, generated scene, restitch, and
   final playback. All newly saved media URLs should start with
   `https://media.recipeflow.top/`. The worker and Edge functions now fail
   uploads if R2 is unavailable, so a failed upload remains visible.

The Supabase database, Auth, and Edge Functions remain in use. Supabase Storage
is retained temporarily for old objects and old app versions; new media uploads
use R2.

## Existing objects and URLs

Historical media migration was skipped for this rollout. Existing
`story-media` objects and their stored URLs remain in Supabase Storage until
you delete them later. No database URLs were rewritten. A partial, non-destructive
copy was started before the migration was skipped, so some old keys also exist
in R2. Keep both copies until you confirm which files are still referenced by
rooms or installed app builds.

If you later decide to keep old media in R2, run
`scripts/migrate_media_to_r2.py --copy` with `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, and the five `R2_*` variables above in your local
environment. Then run the script with `--rewrite`; it updates stored public
URLs only when the destination R2 object exists. It copies objects without
deleting originals. Review the counts and play old films before deleting
Supabase objects. Previously installed app builds may still have cached old
URLs, so keep those files reachable during the app rollout.

## Lifecycle cleanup

The active Supabase Cron job `cleanup-r2-expired-videos` invokes the deployed
`cleanup-expired-videos` Edge Function at **03:00 Malaysia time every day**
(**19:00 UTC**). It uses `pg_net` and reads a dedicated token from Supabase
Vault at run time; the matching `R2_CLEANUP_CRON_TOKEN` is an Edge Function
secret. The Vault entries are `r2_cleanup_cron_token` and
`r2_cleanup_anon_key`. Do not put either value in the app, migration file, or
cron command. The job is created by
`20260924115646_schedule_r2_cleanup.sql` and set to Malaysia time by
`20260924141424_reschedule_r2_cleanup_to_malaysia_3am.sql`.

The old database cron only deletes Supabase Storage metadata; it cannot remove
R2 objects. The Edge cleanup removes source scene clips for both Friends
Highlights and Micro-Scene seven days after their latest generation, whether
or not they were stitched. Stitched final cuts in both modes have no scheduled
expiration. The function also attempts to remove expired files from legacy
Supabase Storage.

For the unified Friends Highlights policy, apply
`20260925120000_unify_short_movie_video_retention.sql` and deploy the updated
`orchestrate-media`, `stitch-film`, and `cleanup-expired-videos` functions before
releasing the updated app. The database cron retains its cleanup timestamp
until the R2-aware Edge cleanup succeeds, so failed R2 cleanup can retry.

Check **Supabase Dashboard → Integrations → Cron** for the job and its run
history, or query `cron.job` and `cron.job_run_details` in the SQL editor. A
successful Cron run submits an HTTP request; inspect the corresponding
`net._http_response` status or the Edge Function logs to confirm the cleanup
itself returned HTTP 200. A manual invocation through the same Vault-backed
request path returned HTTP 200 on 24 September 2026 and reported zero eligible
rooms.

## Remove test videos before public launch

Keep test videos available during the final test. After testing is finished,
stop new renders and wait for any running render or stitch to finish. Then use
`scripts/purge_prelaunch_videos.py` to remove **all generated MP4s under
`rooms/`** from both R2 and legacy Supabase Storage. It also clears room and
scene video URLs in the database and returns affected rooms to the lobby.
Reference photos, audio, accounts, credits, and room membership remain.

Install the script dependencies with `python3 -m pip install boto3 supabase`.
Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `R2_ACCOUNT_ID`,
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME` in the shell
running the script. Keep these values out of the repo and app build.

First run `python3 scripts/purge_prelaunch_videos.py` to see the counts without
changing anything. When the final test is complete, run
`python3 scripts/purge_prelaunch_videos.py --execute --confirm-project-ref xglkynabkhbusmgsnnga --confirm-r2-bucket YOUR_R2_BUCKET_NAME`.
Run the dry run again afterward; all four counts should be zero. If a render
finishes after the purge, run it again before launch.

The purge does not remove the bundled sample video under `defaults/`, videos
already saved to testers' camera rolls, or copies held by an external rendering
provider. Development devices can also retain old movie URLs in local app
storage; clear the development app's data or reinstall it after the purge.
