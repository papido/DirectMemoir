# Connect free rewards to DirectMemoir

LevelPlay rewarded ads accumulate eligible provider-reported revenue from verified
completions; $0.13 earns one credit, with up to 20 ad starts per UTC day,
15 seconds between ads, and a 10-minute break after every five confirmed
completions. Rewarded ads and the Free button remain disabled. See [LevelPlay setup](levelplay-rewards.md) for the
five native adapters, consent, signed callbacks and required native build.
Credit transfers between accounts are disabled.

**Current status: CPX survey discovery is disabled in the mobile client and
`free-rewards` Edge Function.** New survey inventory is not requested and CPX
entry points are hidden. The signed CPX callback remains available to settle
late completion notifications for surveys users may already have finished.

When enabled, users can access **Take a Quick Survey** (CPX Research). Torox support remains
configured on the server and its UI can be enabled after publisher registration.
The survey flow does not look up country or assign reward tiers. For survey inventory,
the server passes the user's connection IP to CPX's API as required for matching;
CPX determines survey availability. Every $0.13 in verified user rewards converts
to one credit; smaller amounts accumulate. There is no five-video cycle,
45-second interval, or 15-minute video cooldown in this flow.

MAX is removed from the active client and native build configuration. No MAX
credentials are needed. LevelPlay requires its own network accounts and consent
configuration; surveys do not require an ad-enabled native build.
The old database ledger and callback branch remain for historical settlement;
new video starts are disabled by the cutover migration.

## 1. Register CPX Research

1. Open https://publisher.cpx-research.com and register a publisher account.
2. Add DirectMemoir as an app/property. Supply its real app/store URL and platform
   details as requested. Complete any publisher/app approval requested by CPX.
3. Use its API integration for survey inventory. The app already opens the
   returned survey link in react-native-webview; no CPX native SDK is needed.
4. Copy the **App ID** and **App Secure Hash** from the app integration settings.
5. Set **Currency Name (Singular)** to `Credit`, **Plural** to `Credits`, and both
   **Currency Factor** and **Currency Factor for Bonus** to `7.69` (or `7.6923`
   if CPX accepts four decimal places). This pays about 7.69 credits per $1 of
   publisher revenue, matching the app's $0.13-per-credit value. Set the bonus
   factor the same to pass survey screen-out/rating bonuses through at the same
   rate. The callback converts CPX's `amount_local` Credits into the USD-equivalent
   ledger amount before granting credits.
6. Configure the postback below. Enable transaction verification and reversal
   notifications. Confirm the exact placeholder names in your CPX dashboard.

The API requests use the signed-in Supabase UUID as the stable external user ID.
The server creates the entry hash. It checks surveys of five minutes or less,
excludes webcam surveys, and refreshes inventory within 120 seconds. With no
eligible survey, the Quick Survey button stays disabled.

## 2. Register Torox

1. Open https://torox.io and apply as a publisher/monetization partner. Complete
   the onboarding and approval requested by Torox.
2. In **App Placements**, choose **Add App** and enter DirectMemoir's details.
3. Choose **Offerwall** for the hosted wall used by this integration.
4. Configure currency name **USD**. Set one user USD unit per $1 for full value
   pass-through, or set your intended user payout share. The code converts the
   user `amount`, rather than publisher `payout`, at $0.13 per credit.
5. Copy the **placement/app ID** and **App Key/token**. Ask the account manager to
   enable the server session endpoint if your account cannot access it.
6. Configure the postback below and reversal notifications. The receiver supports
   negative reversal amounts. Customize the wall's logo/colors if desired.

The backend creates a fresh wall through POST /partner/session and returns only
its one-time wall URL to the app. The App Key never reaches the client. Torox's
postback tester uses conversion ID 100: valid tests are acknowledged but do not
mint credits. Test real completion on an approved staging/live test account too.

## 3. Configure Supabase

In the existing Supabase project, open **Edge Functions → Secrets** and add:

| Secret | Value |
| --- | --- |
| `CPX_APP_ID` | CPX App ID |
| `CPX_SECURE_HASH` | CPX App Secure Hash |
| `CPX_REWARD_CURRENCY` | `Credits`, matching CPX's configured plural currency |
| `CPX_CALLBACK_SECRET` | A newly generated private random token |
| `TOROX_PLACEMENT_ID` | Torox placement/app ID |
| `TOROX_APP_TOKEN` | Torox App Key/token |
| `TOROX_CALLBACK_SECRET` | Another independent private random token |
| `TOROX_CALLBACK_IPS` | `44.212.211.226`, unless Torox documents a change |
| `FREE_REWARDS_ENABLED` | `false` during setup; `true` when ready |

Surveys do not require `IPINFO_TOKEN`; their connection IP goes directly to CPX
for survey matching. The separate LevelPlay ad flow now requires this backend
secret for IPinfo country checks and adds Android VPN signals plus an optional
device-country comparison. See [LevelPlay setup](levelplay-rewards.md).

Use at least 32 random bytes for each callback secret, for example generating
64 hexadecimal characters with `openssl rand -hex 32` twice. Keep these secrets
in Supabase; never prefix them with EXPO_PUBLIC or paste them into app code.
The existing SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are runtime-provided.

Apply the project's pending migrations through the normal deployment process.
The rewards migrations must run in this order if not already applied:

1. `supabase/migrations/20261028041316_verified_free_rewards.sql`
2. `supabase/migrations/20261028094322_all_tiers_offer_rewards.sql`

Deploy both Edge Functions from this repository: **free-rewards** and
**reward-callback**. Keep their `verify_jwt=false` settings from config.toml:
free-rewards verifies the bearer session itself with auth.getUser, while the
callback endpoint verifies provider signatures and the private URL secret.
The existing WebView native dependency requires an updated native build if the
installed app does not already include it. Rebuild after removing MAX adapters.

## 4. Set the callback URLs

This repository is linked to project `xglkynabkhbusmgsnnga`. Confirm it is your
intended production project before copying these URLs. Replace the secret marker
with the matching private secret you saved in Supabase. Leave provider macros in
braces; the provider fills them in on completion.

CPX:

```text
https://xglkynabkhbusmgsnnga.supabase.co/functions/v1/reward-callback?provider=cpx&key=YOUR_CPX_CALLBACK_SECRET&user_id={user_id}&event_id={trans_id}&hash={secure_hash}&amount={amount_local}&status={status}
```

The CPX receiver requires the per-transaction MD5 hash and status 1 (complete) or
2 (reversed). It also accepts native query names trans_id, secure_hash, and
amount_local. Verify those macros against your placement's Postback Settings.

Torox:

```text
https://xglkynabkhbusmgsnnga.supabase.co/functions/v1/reward-callback?provider=torox&key=YOUR_TOROX_CALLBACK_SECRET&user_id={user_id}&event_id={id}&offer_id={oid}&amount={amount}&currency={currency_name}&sig={sig}
```

If Torox appends the documented parameters automatically, configure the base URL
ending in `?provider=torox&key=YOUR_TOROX_CALLBACK_SECRET` instead. The receiver
also accepts native names id, oid, and currency_name. Confirm this in its tester.
It requires the placement signature, private URL secret, and documented source
IP. Successful transactions/duplicates return plain 1. Invalid requests return
non-2xx and 0 so the provider can retry.

## 5. Activate and check the app

Enable FREE_REWARDS_ENABLED after deploying the migrations/functions and setting
the provider credentials. In the updated native app, sign in and press **Free**:

- Users should see Take a Quick Survey. With no short survey, it is disabled.
- Torox can be enabled in the app after publisher registration is complete.
- Completing $0.06 of surveys plus $0.07 of tasks should add exactly one credit.
- Replaying the same completion must not add another credit.
- Provider reversals should reclaim available credit or offset future earnings
  if the user has already spent it. No local WebView message grants credits.

Survey inventory depends on location and profile; account approval does not
guarantee that a survey is always available. Update hosted privacy disclosures
for CPX and Torox attribution before launch.

The wallet uses integer millionths of USD, atomic database updates, service-only
mutation permissions, and persistent event IDs. Local memory/AsyncStorage is a
balance display cache and cannot mint real credits. For CPX survey inventory the
server passes the final trusted X-Forwarded-For address; verify that the deployed
gateway sanitizes or appends this header. Survey requests do not run the separate
rewarded-ad country/VPN checks.

## References

- CPX API documentation: https://www.cpx-research.com/main/en/doc.php
- Torox publisher integration: https://torox.io/publisher-integration-guide/
- Supabase deployment: https://supabase.com/docs/guides/functions/deploy

The latest LevelPlay frequency and connection checks are local changes awaiting
deployment and a new native mobile build. Ads, CPX discovery, and the Free entry
remain disabled.
