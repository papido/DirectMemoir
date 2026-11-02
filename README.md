# DirectMemoir 🎬🍿

**DirectMemoir** is a collaborative turn-based mobile application where friends
make short films together. New Crew-Scenes include an intro card, four generated
5-second scenes, and an epilogue card; friends can join the writers' room through
**WhatsApp** or **iMessage**.

The backend runs strictly on the **Supabase $0 Free Tier** (Auth, Postgres with
RLS, Storage, Realtime, and Deno Edge Functions). Monetization and in-app credit
purchases are managed via **RevenueCat** with server-side webhook validation.

---

## Terms, content rights, and IP complaints

Terms of Service and Copyright & IP Policy are available offline from sign-in
and Profile. All email, Apple, and Google authentication actions require an
explicit adult-use and terms acknowledgment. Existing signed-in accounts see
an agreement screen before accessing the app when this policy version has not
been acknowledged on the device. The version, time, and adult declaration are
stored locally per account; this is not verified age or a server consent audit.

Rights holders can email `fauzankamadev@gmail.com` without an app account.
In-app Copyright or intellectual property reports include complaint guidance.
The developer must review reports, remove or restrict infringing content, and
act on repeat infringement; policy text does not perform those tasks automatically.

Edit `src/constants/legalDocuments.json` and run `npm run legal:build` to rebuild
the matching public pages at `privacy-policy/terms/index.html` and
`privacy-policy/copyright/index.html`. The account-deletion request page is at
`privacy-policy/delete-account/index.html` and is linked from the Profile screen.
Deploy the `privacy-policy` folder to the existing website so `/terms/`,
`/copyright/`, and `/delete-account/` are publicly reachable. Use
`https://recipeflow.top/delete-account/` as the Google Play account deletion URL.
Bump `LEGAL_VERSION` in `src/stores/legalAgreementStore.ts` for material changes that
require renewed acknowledgment. See [the release checks](docs/content-rights-release.md)
for provider licenses, hosting, and App Store Connect settings still requiring review.

## In-app reporting and admin review

Crew members can report other members from the share-credit modal. The crew
header, saved scene cards, intro/outro pictures, video previews, and premiere
screen also provide Report actions. Reports include a reason, optional details,
and evidence captured from server-saved content. Submitters cannot read private
reports or change moderation decisions. Open duplicate reports are deduplicated;
submission is limited to five reports per account per ten minutes.

The **Reports** bottom tab appears between Crew and Profile only for the verified
Supabase Auth account with email **fauzankamadev@gmail.com**. Backend checks use
the Auth user record, never the editable profile or a client-supplied admin flag.
The queue lists open reports oldest first and supports media previews, required
review notes, reviewing/dismissed/actioned statuses, and an append-only action
history. Pull to refresh; check the queue regularly and review urgent reports
promptly. The 24-hour queue indicator is an operational reminder, not an
automatic review process.

**Permanently suspend & remove all media** is available when a report identifies
a user account. Suspension blocks that account from accessing crew records,
joining or creating crews, and generating content. It is permanent and cannot be
restored. The follow-up removal deletes media attributed to that user, including
shared stitched films containing their scenes; older unlinked files and copies
already downloaded by users may remain. If media removal fails, the account
stays suspended and cleanup can be retried from the report. Evidence URLs can
expire or become unavailable after removal, so review the evidence first.
Suspension and removal are enforced by database access rules, write triggers,
and Edge Function admission checks. Open room screens recheck access every
30 seconds. Room-level and master-video reports without an attributed user do
not show this account-suspension action.

Active member, photo and scene reports hide the reported creator's content from
the crew. Any current crew member can use **Kick Member** in the Crew member window to
remove another member from that crew, including the host. Kicking the host
transfers ownership to the member performing the kick. Self-kicking, kicking
outsiders, and moderation by suspended accounts are rejected. Kicking revokes
crew access and requires fresh approval to rejoin; existing contributions stay
in the crew.

**Block User and Remove** creates a persistent, account-to-account block and
is available from member actions and the member report form. It removes the
blocked person from every crew shared with the blocker. The pair
cannot join a crew containing the other until the blocker unblocks them. The
blocker no longer sees the blocked person's crew contributions; existing
contributions remain visible to other crew members. Unblocking does not restore
membership; a new join request still needs crew approval. Manage blocks from
Profile → Blocked Users. Apply
`20261016120000_block_users_with_crew_removal.sql` with `supabase db push --linked`.

The host can refresh the room invite code from the Invite Crew modal. Refreshing
invalidates the previous short code; previously shared full room links still
work. Apply `20261014135930_add_refreshable_crew_invite_codes.sql` with
`supabase db push --linked` to enable code rotation.

All new camera/gallery reference, frame and avatar uploads pass through
`r2-upload-url` for server-side OpenAI image moderation **before** publishing
the exact checked bytes to R2. Missing keys, flagged photos and moderation
outages refuse the upload. Old clients no longer receive image PUT URLs.
Database publication triggers reject new, unapproved photo URLs even through
direct writes or privileged room RPCs. Existing URLs are grandfathered during
the migration, not retrospectively certified safe. Signup metadata cannot set
an arbitrary avatar: an unapproved signup avatar becomes the default avatar.
Old clients must upgrade; previously issued PUT URLs expire after five minutes. Existing
photos are not retrospectively scanned. Generated intro/outro images retain
their provider safety checker, and generation prompts retain text checks. Story
plots, scene prompts, and intro titles are screened server-side before provider
processing or database writes; generated and refreshed scene text is checked
before it is saved. Media generation still performs its own prompt checks.
Automatic checks are not perfect and not every category supports image inputs.

Intro titles and outro epilogues show `Edited by` after a text change. Each card's
report targets its latest authenticated text editor, falling back to the movie
creator for an unedited card. The report RPC resolves this from saved attribution,
ignoring a client-supplied user ID. Historical reports retain their original targets
and evidence. Editor tracking starts with new edits after deployment; past editors
cannot be recovered from existing story records.
Apply `20261017034252_attribute_story_card_text_editors.sql` with `supabase db push`,
then deploy `micro-scene-story`, `orchestrate-media`, and `remove-reported-media`
and rebuild the app to activate editor attribution and visibility rules.

Profile includes the published support email `fauzankamadev@gmail.com`, community
rules, reporting instructions and a 24-hour review target. This target requires
you to check the Reports tab and email regularly; it is not automated review.
Update the hosted privacy policy to disclose photo processing by OpenAI, report
data and retention, and add the same contact information to App Store Connect.

### Media takedown configuration

Before using permanent media removal or account deletion, add these Supabase
Edge Function secrets:

- `CLOUDFLARE_MEDIA_ZONE_ID`: zone ID for the domain hosting `R2_PUBLIC_URL`.
- `CLOUDFLARE_CACHE_PURGE_TOKEN`: Cloudflare API token with **Zone → Cache Purge**
  permission, limited to that zone. Keep it server-side, never `EXPO_PUBLIC_*`.

Reported-media removal and account deletion fail closed when these secrets are
missing. Account deletion removes attributed R2 media, legacy `story-media`
objects, and private scene pictures before calling the account-deletion RPC. If
storage cleanup or the RPC fails, the client stays signed in and does not report
success; retrying is safe after partial media cleanup.
Reported-media removal restricts the crew first, so content remains hidden
until setup and retry.
New shared-helper uploads use `Cache-Control: no-store`; still configure purge
for older cached objects. The purge targets only affected crew and user media
paths, not the whole zone. Do not configure URL transform rules that move those
objects outside their recorded paths.
Neither media removal, kicking nor blocking can recall downloaded copies or
third-party URLs. Blocking hides in-app contributions from the blocker; it does
not delete the other person's media for the rest of the crew.

To activate the UGC safety and block features, apply the migrations (including
`20261010020540_block_crew_members.sql` and
`20261010023126_in_app_reports_and_admin_review.sql` and
`20261010025840_complete_ugc_safeguards.sql` and
`20261016120000_block_users_with_crew_removal.sql`), then deploy
`orchestrate-media`, `micro-scene-story`, `r2-upload-url`, `remove-reported-media`,
`delete-account`, and `delete-crew-room`. Run `npm run check` and
`node --test tests/reporting.test.cjs tests/image-moderation.test.cjs tests/media-safety.test.cjs tests/guest-generation.test.cjs` to verify
the frontend and moderation access rules.
Also deploy `serverless-gpu/ffmpeg_pipeline_worker.py` (`npm run deploy:media`)
so in-flight stitches cannot republish media after a crew takedown.

## 🌟 Key Features

Joining a crew by pasted code or invite link sends a pending request. Existing
crew members see the person's avatar and name beside Invite, with a tick to
approve and an X to reject. Pending people are not added to the crew until
approved. Approval checks the crew capacity again; leaving requires fresh
approval to rejoin. Apply `20261014074008_require_crew_join_approval.sql` with
`supabase db push --linked` before using this flow.

1. **Collaborative Turn-Based Writers Room**:
   - **Crew-Scene:** An intro, four 5-second scenes, and an outro make a
     25-second movie. The backend reserves each scene for a crew member when
     the movie is created. Reserved directors can render scenes independently,
     in any order. Each scene starts with one empty prompt field and optional **Fill Hint**. AI
     rewrites the prompt around one visible speaker, preserving the speaker's
     action and dialogue meaning, with the setting anchored to the generated intro photo.
   - **Your Picture:** Each scene uses the original picture selected on this
     device as its visual reference.
   - **Crew capacity:** Up to four members, including the host. Every scene card
     shows its reserved director; reservations rotate through the crew.
   - Real-time turn notifications & lock: Live updates on who is writing, scene
     progression, and genre-curated prompt inspirations.

2. **Direct WhatsApp & iMessage Invites**:
   - One-tap WhatsApp invites (`whatsapp://send?text=...`) and iMessage invites
     (`sms:&body=...`).
   - Deep linking with custom URL scheme (`cinerelay://room/{id}`).

3. **Visual Continuity & Sequential Frame Chaining**:
   - **Optional 1–2 Reference Images**: Upload concept/character art when
     creating a film.
   - **Scene 1**: Image-to-Video generation conditioned on uploaded
     reference images.
   - **Last-Frame Extraction**: The final frame of each scene is extracted and saved
     to Supabase Storage (`story-media/frames/`).
   - **Scenes 2–4**: Each next scene continues from the prior scene's last
     frame and its saved director prompt.

4. **Multi-Stage AI Generative Pipeline**:
   - **Stage 1 (Narrative & Prompt Directing):** Refines scenes into visual camera
     prompts with character and narrative continuity aligned with reference art.
   - **Stage 2 (Soundtrack Composition):** Suno API / Fal.ai MiniMax Music
     composes a soundtrack locked to the room's genre, BPM, and
     musical key.
   - **Stage 3 (Sequential Video Chaining):** Fal.ai MiniMax Image-to-Video
     renders 4 continuous 5-second scenes.
   - **Stage 4 (Master Synchronization):** Combines audio, video, and lyrics
     into a synchronized master cut.

5. **Monetization via RevenueCat ($0 Supabase Backend Fulfillment)**:
   - In-app credit packs:
     - 🎟️ **1 Film Pass**: $1.99 (1 Credit)
     - 🎬 **Director's Pack**: $6.99 (5 Credits - Most Popular)
     - 🏆 **Studio Executive Pass**: $14.99 (15 Credits - Best Value)
   - Edge Function webhook (`revenuecat-webhook`) receives purchase receipts,
     validates signatures, and increments user credits atomically in Supabase
     PostgreSQL.

6. **Supabase $0 Free Tier Invariants**:
   - PostgreSQL with strict Row Level Security (RLS).
   - Realtime Postgres Changes on `story_rooms`, `story_turns`, and
     `room_members`.
   - Public Storage bucket `story-media` for audio/video assets.
   - Supabase Deno Edge Functions for AI orchestration and RevenueCat webhooks.
   - Multi-provider Auth: Email + Password, Google, and Apple ID
     Access. Credits are purchased in-app; new accounts do not receive a signup grant.

---

## Scene picture and background consistency

Your Picture is saved on this device, separately for each signed-in user and
movie. Choosing or removing it requires no upload. Every scene uses this original
picture as its only visual reference. Rendering does not extract a person, blend
pictures, use the generated intro as a starting image, or chain a prior video frame.

At render time, the original picture passes moderation and uploads to the private
`personal-scene-pictures` bucket. The server checks the authenticated owner before
signing it for the video provider. Local file paths, private storage paths, and
signed download URLs stay out of saved shared scene records. Pictures selected on
one device are not synced to other devices.

The intro still and all scene prompts share the same plot-based establishment
instructions. Each scene receives a background lock covering architecture, layout,
furniture, fixed props, materials, colors, lighting, weather, and time of day.
Only the camera directive may vary the view of that background; scene action and
dialogue remain specific to each scene. The still image's no-people instructions
are excluded from video prompts. This is a prompt constraint, so generated
backgrounds can still differ between renders.

Deploy `micro-scene-story` and `orchestrate-media` with `npm run deploy:media`, then
release the updated app JavaScript. No new database migration or native module is
needed for this change. Existing installations still need the private picture
bucket and moderation upload function from the previous release. Old clients
that submit blended-reference metadata must update and select their picture again.

The iOS build includes a version-specific compatibility patch for RevenueCat
5.32.0 under newer Swift compilers. The Expo plugin applies RevenueCat's upstream
initializer relocation after Pod installation; newer SDK versions are untouched.
See the [upstream Swift compatibility fix](https://github.com/RevenueCat/purchases-ios/commit/870899891ac9a05118ae6ee16d4ae189b2c1eac2).

The iOS scene lifecycle plugin configures Expo's scene delegate to create the
window, start React Native, and forward lifecycle events and deep links. This
keeps generated native projects compatible with iOS 27's startup requirements.

## 🛠️ Architecture & Tech Stack

- **Mobile Client:** Expo React Native (TypeScript), Zustand,
  `react-native-purchases` (RevenueCat), `@supabase/supabase-js`, `expo-av`,
  `expo-linking`, `expo-sharing`.
- **Database & Storage:** Supabase PostgreSQL with RLS, Supabase Storage
  (`story-media`), Supabase Realtime channels.
- **Backend Compute:** Supabase Deno Edge Functions:
  - `orchestrate-media`: multi-engine AI generation & fallback simulation.
  - `revenuecat-webhook`: server-side webhook validation & credit ledger.
- **AI Integrations:** OpenAI / Anthropic (script & lyrics), Suno / MiniMax
  Music (soundtrack), Fal.ai MiniMax Video (5s video clips).

---

## 📁 Repository Structure

```
CineRelay/
├── supabase/
│   ├── config.toml                            # Supabase CLI configuration
│   ├── migrations/
│   │   └── 20260826000000_cinerelay_init.sql  # DDL, RLS, Storage, Triggers, RPCs
│   ├── functions/
│   │   ├── orchestrate-media/index.ts         # AI generation pipeline (ApiFrame Suno v5.5, Fal.ai MiniMax H3 Max)
│   │   ├── revenuecat-webhook/index.ts        # RevenueCat purchase validation
│   │   └── deno.json                          # Deno imports & config
│   └── seed.sql                               # Demo showcase rooms and films
├── src/
│   ├── components/
│   │   ├── CreditBadge.tsx                    # Top bar credits badge & paywall opener
│   │   ├── GenreCard.tsx                      # Musical genre card with BPM & Key preview
│   │   ├── InviteModal.tsx                    # Direct WhatsApp & iMessage modal
│   │   ├── MediaSyncPlayer.tsx                # Synchronized video + music + lyrics player
│   │   └── PaywallModal.tsx                   # RevenueCat credit store & checkout
│   ├── constants/
│   │   ├── music.ts                           # Genres, BPM presets, and musical keys
│   │   └── theme.ts                           # Cinema Dark color palette & styles
│   ├── screens/
│   │   ├── AuthScreen.tsx                     # Cinema login (Email, Google, Apple)
│   │   ├── HomeScreen.tsx                     # Active rooms, premiere vault, hero banner
│   │   ├── CreateRoomModal.tsx                # Title, genre, BPM, key setup wizard
│   │   ├── LobbyScreen.tsx                    # Turn sequence board & invite triggers
│   │   ├── StoryRoomScreen.tsx                # Turn-based writer's studio & script history
│   │   ├── GenerationStudioScreen.tsx         # Realtime 4-stage AI production timeline
│   │   └── FilmPremiereScreen.tsx             # Short film player, credits roll, and social export
│   ├── services/
│   │   ├── supabase.ts                        # Supabase client with AsyncStorage session
│   │   ├── revenuecat.ts                      # RevenueCat SDK & purchase handling
│   │   └── sharing.ts                         # WhatsApp, iMessage, SMS & deep link URLs
│   ├── stores/
│   │   ├── authStore.ts                       # User session, credits, account linking
│   │   ├── roomStore.ts                       # Realtime rooms, turns, and generation state
│   │   └── paywallStore.ts                    # In-app purchase packages & checkout modal
│   └── types/
│       └── index.ts                           # TypeScript data interfaces
├── App.tsx                                    # Root component & state router
├── app.json                                   # Expo app configuration
├── package.json                               # Dependencies and scripts
└── tsconfig.json                              # TypeScript configuration
```

---

## 🚀 Getting Started

### 1. Prerequisites

- Node.js 18+
- Expo CLI (`npx expo`)
- Supabase CLI (`npm install -g supabase` or via npx)

### 2. Install Dependencies

```bash
npm install
```

### 3. Environment Configuration

Create a `.env` file based on `.env.example`:

```env
# Supabase
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key

# RevenueCat
EXPO_PUBLIC_REVENUECAT_APPLE_KEY=appl_your_apple_key
EXPO_PUBLIC_REVENUECAT_GOOGLE_KEY=goog_your_google_key
REVENUECAT_WEBHOOK_SECRET=your_webhook_secret

# AI Production Engines
OPENAI_API_KEY=sk-proj-...
FAL_KEY=fal_...
```

Micro-Scene story and card generation requires the OpenAI and R2 secrets.

### 4. Deploy Supabase Backend

Authenticate with the Supabase CLI, then apply pending database migrations before
deploying the Edge Functions:

```bash
supabase migration list --linked
supabase db push --linked
supabase functions deploy --project-ref xglkynabkhbusmgsnnga
```

To also deploy the Modal FFmpeg worker and media Edge Functions, install the
Modal CLI (for example, with `brew install modal`), authenticate with Modal and
the Supabase CLI, and run:

```bash
npm run deploy:media
```

This script deploys the worker and media functions; it does not apply database
migrations. Run `supabase db push --linked` first. The migration
`20261011103206_validate_only_new_image_publications.sql` prevents unchanged
photos from blocking credit deductions or scene reservations with a false
“Photo safety check required” alert. Newly published images still require safety
approval.

Movie setup, intro/outro image retries, scene renders, and final stitching use
persistent `background_jobs` records and a Modal worker. Once the crew page shows
Processing, users can switch apps or close DirectMemoir. Modal monitors the work
and saves the results without the phone. Returning to the app refreshes the
story, artwork, scene clips, and final cut from Supabase. Movie setup saves its
story plan first, then queues the intro/outro JPEGs after the first successful scene render. Failures
remain visible in the crew page, with retries for story setup and pictures.

Apply `20261017092303_persistent_background_jobs.sql` before deploying this release:

```bash
supabase db push --linked
npm run deploy:media
```

The deploy script includes the new `background-jobs` Edge Function and the Modal
`webhook_background_job` and `webhook_mute_video` endpoints. The scene-audio endpoint
removes the video provider's audio and adds narration before the clip is saved.
They use the existing shared stitch secret
(`MODAL_STITCH_SHARED_SECRET`, with the existing R2 key fallback). The default
worker endpoint uses the current `papido` Modal workspace. If deploying to another
workspace, set `MODAL_BACKGROUND_JOB_URL` and `MODAL_FFMPEG_MUTE_VIDEO_WEBHOOK_URL`
in Supabase to the HTTPS URLs Modal prints for `webhook_background_job` and
`webhook_mute_video`. Release the updated app JavaScript after the backend.
The existing Supabase `OPENAI_API_KEY` also needs access to `gpt-realtime-2.1-mini`.
The Edge Function passes it only to the authenticated Modal scene-audio request;
it is never included in saved scene data, background-job inputs, or app responses.
The job inputs are readable only by the server; the app can read only its own
job status/results while it still has crew access. User access tokens are passed
to the worker during submission and are not saved in the database. Final-cut
metadata is stored per movie, so completion survives reinstalling the app.
Where Supabase Cron is enabled, jobs lost for over an hour are marked failed and
finished job records are removed after seven days. Saved movie media has its
existing retention period. Supabase stages still have runtime limits; provider
errors/timeouts are shown as failures rather than successful completion.

On iOS, photo-upload requests, story requests (including Fill Hint prompt
refreshes), and background-job submissions use file-backed
native background transfers, so an already-started transfer can continue when
JavaScript is suspended. The UI receives the result when the app resumes. Image
preparation and other local work still require the app to run; switching away
before a transfer starts can pause that preparation. This does not keep arbitrary
screen loading active in the background or guarantee completion after force-quit.

Scene picture preparation and render admission also request a finite iOS
background execution window. It ends when the server accepts the render; the
Modal worker then owns generation. This requires rebuilding the native iOS
development app (`npx expo run:ios --device`); reloading Expo or running
`npm run deploy:media` does not update native code. iOS still controls how much
background execution time it grants, so local preparation may resume on return
if that allowance expires before the server accepts the request.
The transfer change uses the existing `expo-file-system` native module. Validate
on a physical iPhone: switch apps during a photo upload or job submission, return,
and confirm the saved photo/job appears once, including after a rejected photo
or interrupted connection.

Micro-Scene clips are generated and stitched at 480p in a 16:9 frame.
Movies can be stitched as soon as any scene has finished rendering, including
one-, two-, and three-scene cuts. Each rendered scene and the final cut can be
exported directly without an additional credit charge. New final stitches have
no DirectMemoir watermark. Older watermarked cuts can be re-stitched to produce
a clean final cut while their source clips are available. Empty short movies can be deleted before rendering a scene. Scene 1 must finish
rendering before creating the next movie.

New movies use Crew-Scene only. The New Movie modal accepts a plot, and one
`gpt-5.6-luna` call returns an original title and four scene ideas. A second
call derives a short outro lesson from those scenes during movie creation. The `micro_scene_stories.movie_analysis` JSON stores this response
per movie. Existing Micro-Scene records remain readable.

When “Include Intro and Outro pictures” is checked, Fal.ai's
`fal-ai/flux/schnell` generates a 16:9 scenery-only intro image and an outro
image from the saved lesson after the first successful scene render. Movie creation
saves the story without generating pictures. Unchecked movies skip both image jobs. If either requested image fails, it can be retried; saving Scene 4 preserves an existing outro. Each scene editor starts
with one empty prompt field and can fill it with hints. Scene videos use Fal.ai
MiniMax H3 Max Turbo image-to-video for a 5-second shot, referencing the intro
image. FLUX.1 schnell generates the intro and outro still images.
Each newly rendered scene, from Scene 1 through Scene 4, includes a short English
AI voiceover based on that scene's submitted prompt. Crew-Scene direction and
the narration script are written together in the same `gpt-5.6-luna` request.
Scripts are limited to ten words and 100 characters and moderated before rendering.
The Modal worker uses the OpenAI Realtime WebSocket API with
`gpt-realtime-2.1-mini` and the same `cedar` narrator voice for every scene.
It removes the provider's soundtrack, fits the complete voiceover to the actual
clip duration without cutting video, and embeds it in the saved MP4. Scene exports
use that file directly. Final stitches preserve the voiceovers in scene order;
when selected, silent intro/outro cards are added. Any separately selected soundtrack is mixed quietly
under the narration. Existing scenes receive narration only when re-rendered.
Intro pictures always show the inside of a physical establishment suited to the plot. Intro/outro images are removed by scheduled
cleanup seven days after each image's upload, including unused retakes.
Preview modals show independently scrollable prompts below their media.
When selected, the FFmpeg worker includes both images as two-second title and lesson cards
in the final cut. Configure `OPENAI_API_KEY`, `FAL_KEY`, and the R2 secrets for
`micro-scene-story`. Run `supabase db push` before deploying the updated
functions to apply the movie analysis migration.

### 5. Launch the Mobile App

```bash
# Start Expo development server
npm start

# Run on iOS Simulator (macOS)
npm run ios

# Run on Android Emulator
npm run android

# Run on Web browser
npm run web
```

---

For the guest-account and generation-credit release sequence, see
[the coordinated rollout runbook](docs/rollout.md).

## 💳 RevenueCat Webhook Setup

1. In your **RevenueCat Dashboard**, navigate to **Project Settings >
   Integrations > Webhooks**.
2. Add a new webhook endpoint:
   - **URL**:
     `https://<your-project>.supabase.co/functions/v1/revenuecat-webhook`
   - **Authorization Header**: `Bearer <your_webhook_secret>`
3. Set the product identifiers to match:
   - `cinerelay_1_film` -> 1 credit
   - `cinerelay_5_films` -> 5 credits
   - `cinerelay_15_films` -> 15 credits

When a customer completes a purchase in the app, RevenueCat pings this endpoint,
which automatically increments the user's `credits_balance` in the `profiles`
table.

---

## 📱 Testing WhatsApp & iMessage Invites

- Tapping **"Invite via WhatsApp"** opens WhatsApp with pre-formatted text
  containing the movie title, genre, tempo, musical key, and a one-tap deep link
  (`cinerelay://room/<roomId>`).
- Tapping **"Invite via iMessage"** opens the native Messages app pre-populated
  with the same invite message.
- Clicking the deep link opens CineRelay directly to that room's lobby.

## Crew-Scene rollout

Apply the migrations through
`20261008150000_auto_reserve_movie_scenes.sql`, then deploy
`micro-scene-story` and `orchestrate-media` before publishing an app update.
The database assigns Scene 1 to the movie creator and rotates the remaining
scenes through current crew members. Deleting a movie clears its reservations;
when a member leaves, their unfinished scenes move to the remaining crew.
Existing Micro-Scenes and saved Friends Highlights remain readable.
Crew-Scene uses the existing OpenAI and Fal credentials and one credit per
scene render or retake.


Carousel retention follows each media expiry: expired scene and final-cut cards
are hidden, and picture cards disappear when their images expire. New picture
storage keys record the upload time so retakes get their own seven-day lifetime.
The short movie list refreshes at expiry and every minute; movies with only
expired videos are removed from the list and local cache, while a live final
cut keeps its movie available. Movies without any renders keep their existing
empty-movie retention period.

## Free credits

LevelPlay rewards use completed ads and reconciled provider revenue: $0.13 of
reported ad progress earns one credit, with 20 ad starts per UTC day,
15 seconds between ads, and a 10-minute cooldown after every fifth confirmed
completion. Rewarded ads remain disabled in the server/client code.
Credit transfers are disabled in both UI and backend.
See [LevelPlay setup](docs/levelplay-rewards.md) for the five network adapters,
consent, backend secrets, callback setup and the required native build.

The Free button is hidden and CPX survey discovery is disabled; Torox support is
configured for later activation. See [the rewards setup guide](docs/free-rewards.md) for
backend secrets, provider callbacks, the $0.13 conversion, native builds, and
production activation.
