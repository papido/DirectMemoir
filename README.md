# DirectMemoir 🎬🍿

**DirectMemoir** is a collaborative turn-based mobile application where friends
take turns writing a story, and produce a combine 10s friends highlights or
27-second short film with an intro, three scenes, and an epilogue (via Fal.ai MiniMax API). Friends can be
directly invited to the writers' room via **WhatsApp** or **iMessage**.

The backend runs strictly on the **Supabase $0 Free Tier** (Auth, Postgres with
RLS, Storage, Realtime, and Deno Edge Functions). Monetization and in-app credit
purchases are managed via **RevenueCat** with server-side webhook validation.

---

## 🌟 Key Features

1. **Collaborative Turn-Based Writers Room**:
   - Turn sequencer: Friends take turns writing 3 consecutive scenes (10 seconds
     each) that combine into a 30-second short film.
   - Real-time turn notifications & lock: Live updates on who is writing, scene
     progression, and genre-curated prompt inspirations.

2. **Direct WhatsApp & iMessage Invites**:
   - One-tap WhatsApp invites (`whatsapp://send?text=...`) and iMessage invites
     (`sms:&body=...`).
   - Deep linking with custom URL scheme (`cinerelay://room/{id}`).

3. **Visual Continuity & Sequential Frame Chaining**:
   - **Optional 1–2 Reference Images**: Upload concept/character art when
     creating a film.
   - **Clip 1 (0:00–0:10)**: Image-to-Video generation conditioned on uploaded
     reference images.
   - **Last-Frame Extraction**: The final frame of Clip 1 is extracted and saved
     to Supabase Storage (`story-media/frames/`).
   - **Clip 2 (0:10–0:20)**: Image-to-Video conditioned on **Last Frame 1** +
     reference character art + user prompt 2.
   - **Clip 3 (0:20–0:30)**: Image-to-Video conditioned on **Last Frame 2** +
     reference character art + user prompt 3.

4. **Multi-Stage AI Generative Pipeline**:
   - **Stage 1 (Narrative & Prompt Directing):** Refines scenes into visual camera
     prompts with character and narrative continuity aligned with reference art.
   - **Stage 2 (Soundtrack Composition):** Suno API / Fal.ai MiniMax Music
     composes a 30-second soundtrack locked to the room's genre, BPM, and
     musical key.
   - **Stage 3 (Sequential Video Chaining):** Fal.ai MiniMax Image-to-Video
     renders 3 continuous 10-second scenes.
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

Micro-Scene stories use `gpt-5.6-luna` for the blueprint, initial state, scene
deltas, and epilogue. Fal.ai's `fal-ai/flux/schnell` generates the intro from
the initial story state and the outro from the ending state after Scene 3. The
`micro_scene_stories` table stores one JSON blueprint and story state per short
movie; the FFmpeg worker renders both images as two-second title and epilogue
cards in the final 27-second cut. Configure `OPENAI_API_KEY` and the R2 secrets
plus `FAL_KEY` for the `micro-scene-story` Edge Function before creating a movie.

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
