# Coordinated guest and generation rollout

This release pairs the updated DirectMemoir build with
`20260923085107_secure_guest_generation.sql` and the updated
`orchestrate-media` Edge Function. On 24 September 2026, migration
`20260923085107` was applied to project `xglkynabkhbusmgsnnga` and
`orchestrate-media` version 57 was deployed. All local migrations are now
recorded remotely. The earlier RevenueCat webhook and credit migrations are
also deployed. On 24 September, migration
`20260923162923_revenuecat_product_id_aliases.sql` was applied and
`revenuecat-webhook` version 20 was deployed to recognize the configured
`4cred`, `7cred`, and `16cred` products.

## Release gates

1. Freeze the build source so the tested binary and deployed function come from
   the same revision. Run `npm ci`, `npm run check`, and `npm run test:credits`.
2. In Supabase Auth, enable **Allow anonymous sign-ins** and **Allow manual
   linking**. Verify `directmemoir://auth/callback` is an allowed redirect URL
   and Apple/Google providers are configured for the intended platforms. With
   CAPTCHA enabled, publish the [Turnstile page](turnstile.md) at
   `https://recipeflow.top/turnstile/` and verify guest and email auth from a
   physical-device build before release.
3. Verify the production EAS environment contains the intended
   `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, and platform
   RevenueCat key(s). Verify Supabase function secrets and RevenueCat webhook
   settings separately. Do not copy private keys into `EXPO_PUBLIC_` variables.
   The name-only project and account listings checked during preparation did
   not show any of these `EXPO_PUBLIC_` variables; provision and verify them
   before starting a cloud build. The production build profile now explicitly
   selects the `production` EAS environment.
4. Check the live store version and raise `expo.version` in `app.json` if a new
   store version is required. `eas.json` already auto-increments the production
   build number. Produce a production candidate with
   `eas build --platform ios --profile production` (and Android with the same
   profile if shipping Android). Do not use `--auto-submit` during preflight.
   Submit the tested build ID for store review with
   `eas submit --platform ios --profile production --id <BUILD_ID>` (and the
   Android equivalent when applicable). Hold public availability for cutover.
5. Test the candidate's guest sign-in and metered generation against the
   updated backend before store release. Apple/Google sandbox purchases require
   a separate test backend configured to accept `SANDBOX` webhook events;
   the production webhook accepts `PRODUCTION` events only.

## Production cutover (completed 24 September 2026)

The migration and matching function were deployed together. A live request
without the new generation request ID returned HTTP 426 and the update message.
The `generation_jobs` and `generation_limits` tables exist; only `service_role`
can call `reserve_generation`. The configured limits are 100 requests per UTC
day and 10 per user per hour.

Release the updated iOS/Android build promptly. Older builds cannot provide
the required generation request ID and receive HTTP 426. Store availability and
user adoption are not instantaneous, so expect an old-build interruption.

## Acceptance checks after cutover

- On a fresh installation, anonymous guest sign-in creates a Supabase user and
  profile with exactly two credits. A second anonymous account presenting the
  same device ID receives zero. A reinstall may generate a new local device ID;
  this rollout does not guarantee one trial per physical device.
- A guest creates a room and renders a scene: one `generation_jobs` row reaches
  `succeeded`, and the server profile balance falls by one. A failed render
  reaches `refunded` and returns the credit once. Repeating the same request ID
  does not generate or charge again.
- A signed-in user's balance survives reinstall; a guest linking a new Apple,
  Google, or verified email identity keeps the same user ID and balance.
- An old build's generation request is rejected with HTTP 426; a request with a
  valid ID but no session gets HTTP 401. Neither creates a generation job.
- RevenueCat checkout still waits for the verified webhook ledger entry; one
  transaction adds credits once. Check function logs for admission/settlement
  errors and `generation_jobs` for reservations older than two hours.

`generation_limits` starts at 100 requests per UTC day across the service and
10 per user per hour. Review these values against expected traffic and provider
spend before opening the rollout; a limit hit returns HTTP 429.

Existing local-only guests receive a new anonymous account with zero credits.
Their old local rooms and locally held balance are not transferred. This rollout
does not include a recovery path for those accounts.
