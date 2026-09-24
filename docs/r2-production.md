# R2 production cutover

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
3. Deploy `serverless-gpu/ffmpeg_pipeline_worker.py` to Modal. Deploy the
   Supabase functions `r2-upload-url`, `orchestrate-media`, `stitch-film`, and
   `cleanup-expired-videos`. Release the updated mobile app after the functions
   and custom domain are live.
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

After the custom domain works, run `scripts/migrate_media_to_r2.py --copy`
with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and the five `R2_*` variables
above in your local environment. Then run the script with `--rewrite`; it
updates stored public URLs only when the destination R2 object exists. It
copies objects without deleting originals. Review the counts and play old
films before disabling the old `r2.dev` URL or deleting Supabase objects.
Previously installed app builds may still have cached old URLs, so keep the
old files reachable during the app rollout.

## Lifecycle cleanup

Run `cleanup-expired-videos` daily from a scheduled job with its authorized
service credential. The old database cron only deletes Supabase Storage
metadata; it cannot remove R2 objects. The Edge cleanup now removes generated
`scene_*.mp4` objects while preserving `master_film_*.mp4` files for permanent
Micro-Scene films. Friends Highlights folders expire according to the room's
`video_expires_at` value.

If the scheduled Edge cleanup is not configured, R2 storage will grow even
though database URLs are cleared by the database cron.
