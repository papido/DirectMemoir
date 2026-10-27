# Solo scene generation

Direct Scene submits one five-second video for one credit. A picture is optional:
selected camera/library photos use the existing moderated private upload and
image-to-video path; an empty picture uses text-to-video. The title and prompt
are required. The selected mood and dialogue language are persisted and included
in the provider prompt.

Each submission saves a private `solo_scenes` record and a backing one-scene
project. These projects are excluded from Crew. The server reconstructs the
render input from the saved record, limits it to scene 1, and reuses the existing
background worker, credit reservation/refund, narration, and media storage.
A repeated admission uses the same generation request ID. No intro, outro,
additional scenes, or final stitch is queued.

The Solo feed reloads saved scenes after opening the app and polls pending
renders while the tab is visible. Scene videos use the existing seven-day clip
retention. Failed submissions can be opened as a new Direct Scene attempt.

## Backend rollout

Deployed on 2026-10-27 to the linked Supabase project. Migration
`20261027032015` is applied; `solo-scenes` (version 1), `background-jobs`
(version 20), and `orchestrate-media` (version 162) are active. Live schema and
permission checks passed, all three endpoints correctly reject unauthenticated
requests, and the security advisor reported no new findings. No paid render was
started during deployment verification.

Apply `supabase/migrations/20261027032015_solo_scene_generation.sql` through the
project's migration workflow, then deploy `solo-scenes`, `background-jobs`, and
`orchestrate-media`. The existing `r2-upload-url` and Modal worker must already be
configured and deployed. No new provider keys or client secrets are needed.
`scripts/deploy-media.sh` now includes the Solo endpoint.

Deploy the migration before the functions and updated app: the functions and
Crew room query require the new `is_solo` column. The migration is additive and
does not change existing crew records.

## Verification

- `npm run check`
- `node --test tests/solo-scene-generation.test.cjs tests/private-picture-generation.test.cjs tests/friend-scene-generation.test.cjs tests/guest-generation.test.cjs tests/background-jobs.test.cjs`
- `npx expo export --platform ios --output-dir /tmp/directmemoir-solo-generation-export`

The Solo tests execute the migration in PGlite and check ownership, immutable
input, private picture paths, one-scene limits, credit admission, HTTP dispatch,
provider prompt/image selection, video persistence, and ambiguous client retries.
Provider requests are mocked; these checks do not spend production credits.

After rollout, verify on a device with a credited test account: submit a titled
scene with a selected picture, confirm it appears as a pending card and becomes
playable, then reopen Solo to confirm it is saved. Repeat without a picture to
exercise text-to-video. A paid live render has not been run by the local tests.
