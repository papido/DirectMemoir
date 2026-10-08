# DirectMemoir 🎬🍿

**DirectMemoir** is a collaborative turn-based mobile application where friends
make short films together. New Micro-Scenes include an intro card, four generated
scenes, and an epilogue card; friends can join the writers' room through
**WhatsApp** or **iMessage**.

The backend runs strictly on the **Supabase $0 Free Tier** (Auth, Postgres with
RLS, Storage, Realtime, and Deno Edge Functions). Monetization and in-app credit
purchases are managed via **RevenueCat** with server-side webhook validation.

---

## 🌟 Key Features

1. **Collaborative Turn-Based Writers Room**:
   - Turn sequencer: Friends take turns directing four consecutive 10-second
     Micro-Scenes that combine into an approximately 35-second short film.
   - **Friend-Scene:** An intro, four 5-second scenes, and an outro make a
     24-second movie. Claim any scene without waiting for earlier scenes. Each
     scene starts with one empty prompt field and optional **Fill Hints**. AI
     adds filming direction while retaining the submitted prompt and dialogue
     verbatim, with every character anchored to the same generated intro photo.
   - **Crew capacity:** Up to four members, including the host. Every scene card
     offers a director claim; only one director holds the room lease at a time.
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
     renders 4 continuous 10-second scenes.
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
   - Multi-provider Auth: Email + Password, Google, Apple ID, and Instant Guest
     Access (2 free credits upon signup).

---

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
  Music (soundtrack), Fal.ai MiniMax Video (10s video clips).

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
│   │   ├── AuthScreen.tsx                     # Cinema login (Email, Google, Apple, Guest)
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
│   │   ├── authStore.ts                       # User session, credits, guest access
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
# Optional if the Turnstile page moves
EXPO_PUBLIC_TURNSTILE_PAGE_URL=https://recipeflow.top/turnstile/
REVENUECAT_WEBHOOK_SECRET=your_webhook_secret

# AI Production Engines
OPENAI_API_KEY=sk-proj-...
FAL_KEY=fal_...
SUNO_API_KEY=suno_...
```

Micro-Scene story and card generation requires the OpenAI and R2 secrets.

### 4. Deploy Supabase Backend

To deploy the Modal FFmpeg worker and `orchestrate-media` together, install the
Modal CLI (for example, with `brew install modal`), authenticate with Modal and
the Supabase CLI, then run:

```bash
npm run deploy:media
```

The script deploys the worker first, followed by the linked Supabase function.
Micro-Scene clips are generated and stitched at 480p in a 16:9 frame.

To apply the database schema, RLS policies, triggers, and functions to your
Supabase project:

```bash
# Push database migrations
supabase db push

# Deploy Edge Functions
supabase functions deploy orchestrate-media --no-verify-jwt
supabase functions deploy micro-scene-story
supabase functions deploy delete-short-movie --no-verify-jwt
supabase functions deploy revenuecat-webhook --no-verify-jwt
```

Micro-Scenes start with a movie title, such as `Interstellar`. One
`gpt-5.6-luna` call returns `movie_title`, `intro_hook`, `scene_1_act1`,
`scene_2_act2`, `scene_3_act2`, `scene_4_act3`, and `outro_moral` (10 words maximum). Each
scene includes a title, visual description, and an editable image-to-video
prompt. The `micro_scene_stories.movie_analysis` JSON stores this response
per short movie. New movies do not generate or update blueprints, story states,
or state deltas. Legacy movie records remain readable.

Fal.ai's `fal-ai/flux/schnell` generates a 16:9 intro image from the opening act
and an outro image from the saved lesson after Scene 4.
The scene editor starts with the corresponding saved video prompt; submitting
scenes makes no further GPT calls. Scene videos use Fal.ai MiniMax H3 Max Turbo
image-to-video, with prompts written for a coherent 10-second shot. FLUX.1
schnell generates the intro and outro still images.
The FFmpeg worker includes both images as two-second title and lesson cards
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

## Friend-Scene rollout

Apply `supabase/migrations/20261008045759_friend_scene_and_four_member_crews.sql`,
then deploy `micro-scene-story`, `orchestrate-media`, `cleanup-expired-videos`,
and the Modal FFmpeg worker together with the app update. The migration keeps
existing Micro-Scenes and saved Friends Highlights readable, raises both join
paths to four members, and saves the format and rendered scenes per movie.
Friend-Scene uses the existing OpenAI and Fal credentials and one credit per
scene render or retake.
