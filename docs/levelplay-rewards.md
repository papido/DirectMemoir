# LevelPlay rewarded ads

**Current status: rewarded ads are disabled in both the mobile client and
`free-rewards` Edge Function.** The client and server kill switches override
dashboard credentials and environment flags. CPX survey discovery is also
disabled, and the Free button is hidden. Existing signed callbacks are still handled so previously started
attempts, if any, can finish safely.

When re-enabled, the Free screen can accumulate provider-reported revenue for
completed rewarded ads. Each $0.13 in eligible reported ad revenue earns one
account-bound credit; the remainder carries forward. The planned hard budget is
20 ad starts per account per UTC day, with 15 seconds between ads and a 10-minute
cooldown after every five verified completions. Users may stop after any ad;
they do not have to complete a group. Credit transfers are disabled for all
credits, including old clients. Crew member actions still include kick, block,
and report.

## Native build

The ad button now checks the connection before loading and again before reserving
an ad. A spinner covers the check and ad load; a successful load proceeds to play
from the same click. No-fill and failed checks consume no daily slot. Loading is
explicit: opening the modal or a cooldown ending does not request another ad.

`modules/reward-safety` checks Android's VPN transport and `tun0` interface.
The iOS build does not scan proxy settings, network interfaces, or GPS for ad
eligibility. When the user opens Free, the app requests a background iOS network
check, and checks again before loading and reserving an ad. There is no check at
app launch. Only a proxycheck.io confidence of at least 90 plus either a named,
paid VPN operator or a hosting detection on a hosting network can block an ad.
Apple Private Relay is allowed if identified by the provider or present in Apple's
published relay egress ranges. The Apple feed is fetched only for a positive
candidate and may add delay; it is cached for six hours per function instance.
If proxycheck.io, its key, or the Apple feed is unavailable, the network check
allows the ad. This reduces false positives but makes no guarantee: provider data
and Apple's feed can be incomplete or stale. Provider results are cached by IP
for 60 seconds per instance. Only the ad is blocked; a user can change networks
and retry. The platform value is client supplied and is not device attestation.

Create a free proxycheck.io key and configure the backend secret
`PROXYCHECK_API_KEY`. The registered free tier currently offers 1,000 queries per
day. The HTTPS request uses `tag=0`; it sends no user ID or GPS coordinates.
Publish the updated privacy policy and deploy the Edge Function before enabling
ads.
The optional Android
location switch is off by default and requests foreground permission only when
the user enables it. Denial, disabled location services, no usable fix, or geocoder
failure leaves reward access available without a country comparison. No background
permission is requested. Apple's App Review guideline 5.1.2 prohibits making
location services a condition of compensation; do not make this switch mandatory.

When enabled, the check uses a location at most two minutes old with reported
accuracy within 5 km, then a foreground watch bounded to 10 seconds if needed.
Watch subscriptions are removed when complete or timed out. Expo reports mock
provider locations on Android. These signals do not
detect every spoofer. The system geocoder resolves the country; only that country
and VPN/mock flags reach DirectMemoir's backend, not latitude/longitude. Platform
location/geocoding services can process coordinates. The optional setting resets
when the reward store/account resets.

Set the backend-only `IPINFO_TOKEN` secret using an IPinfo Lite token. The Edge
Function looks up the final address supplied by the trusted gateway in
`X-Forwarded-For` using IPinfo Lite, with a six-second timeout. The iOS network
check uses the same trusted address with proxycheck.io instead. Deploy behind a
gateway that sanitizes/appends that header; never expose this function through a
gateway that merely trusts client forwarding headers. On Android a mismatch blocks this
attempt with a network-change suggestion; IP geolocation, roaming, and border
locations can produce false mismatches. On Android, country provider failure stops new ad requests
without reserving a daily slot. Check results are not persisted or logged.

Client flags and country are editable on compromised devices. Optional location
can also be switched off. These checks are only abuse signals, never proof of
location or a source of reward value. Signed completion verification and provider
revenue reconciliation remain mandatory for credits. IPinfo country does not set
region pricing or estimated revenue. Publish the updated privacy policy before
activation.

This requires a new native build including the LevelPlay dependencies and, on Android,
`expo-location` and the local RewardSafety module, plus deployment of the updated `free-rewards` function.
Only ad client version 4 can start ads; versions 1–3 can still query their ledger
and settle existing completions. Ads remain disabled and the Free entry stays
hidden until separately enabled.

Dependencies are pinned to `unity-levelplay-mediation@9.4.0` and
`react-native-google-mobile-ads@17.4.0`. The Google module supplies UMP consent;
LevelPlay controls all ad loading/mediation. No Google mediation chain or second
Google ad load loop is initialized in JavaScript.

`plugins/withLevelPlay.js` adds adapters for **Unity Ads, Google AdMob, Meta Audience
Network, Mintegral, and Pangle** on both platforms. There is no AppLovin adapter.
Each source still needs its own approved account, app and rewarded placement.

In the EAS environment used for the build, set:

```text
EXPO_PUBLIC_LEVELPLAY_NATIVE_ENABLED=true
ADMOB_APP_ID_IOS=ca-app-pub-YOUR_PUBLISHER~YOUR_IOS_APP
ADMOB_APP_ID_ANDROID=ca-app-pub-YOUR_PUBLISHER~YOUR_ANDROID_APP
```

The native flag controls both Expo plugins and React Native autolinking. With it
disabled, the existing survey-only build still works. Missing native modules in
older binaries also disable the ad capability request. Do not flip this flag in
an OTA update to a binary without the native SDKs. App version is now 1.3.0 and
runtimeVersion follows appVersion; build a new native app for this integration.
Expo Go cannot run these modules.

Production ad-enabled builds require real AdMob application IDs. Development
builds use Google's sample IDs when none are configured; sample IDs are for local
integration checks only, not live revenue or reward validation.

Adapter versions are pinned in the plugin. In particular, the Android AdMob
adapter is 5.18.0 with Google Next Gen 1.5.0; the Google wrapper's Expo plugin is
set to `androidSdk: nextgen`. The iOS adapter is 5.15.0.0 with Google 13.10.0.
Update the wrapper and adapters together to avoid SDK dependency conflicts.
Use Xcode 26+ for LevelPlay. The Expo project's Kotlin version must satisfy SDK
requirements (2.0+, SDK depends on kotlin-stdlib 2.1.x).

The plugin merges attribution IDs from `config/levelplay-skadnetwork-ids.json`.
Refresh with `node scripts/update-ad-network-ids.cjs`, review the changes and
rebuild iOS when the network lists change. Finish the app store advertising,
tracking and data-safety declarations for the networks actually enabled.

## Dashboard configuration

1. Register DirectMemoir in LevelPlay for iOS and Android. Copy each app key and
   rewarded ad unit ID. Create a placement named **EarnCredit**, with reward
   amount **1**, item **Ad progress**. This is a provider completion signal,
   not one DirectMemoir credit. Keep the amount at one.
2. Connect the five network accounts and map their rewarded placements. For the
   Android Google Next Gen adapter, configure the Google App ID in LevelPlay's
   network settings as well as in the build environment.
3. Enable bidding where supported; use waterfall instances only where appropriate
   to an approved source. Start with no price floor. The client does not set a
   bid floor and does not run multiple mediation SDK load loops.
4. Configure and publish Google UMP GDPR/US state messages in AdMob Privacy &
   messaging, including LevelPlay and all enabled partners in vendor/Additional
   Consent lists. The app collects UMP consent before LevelPlay initialization,
   checks `canRequestAds`, and requests iOS ATT permission. LevelPlay reads the
   CMP's stored choices; the app never changes a refusal to consent.
5. Ad privacy choices are available in Profile and Free. The separate do-not-sell
   or share switch defaults on and is forwarded through LevelPlay's privacy API.
   Changing it discards any preloaded ad. Users can load another ad afterward.
6. Set LevelPlay's rewarded ad-unit cap to 20 per day and its pacing to 15 seconds
   where supported. The backend also enforces a 10-minute break after every five
   signed completions. Its limits remain authoritative across devices and restarts.

## Backend settings

Apply `20261029152712_levelplay_rewards_and_remove_credit_transfers.sql` and
`20261029233347_levelplay_revenue_progress.sql`, then
`20261101143746_levelplay_ad_frequency_limits.sql` after the existing free-rewards
migrations. Deploy `free-rewards`, `reward-callback`, and `levelplay-revenue-sync`.
All three keep `verify_jwt=false`: free-rewards verifies bearer sessions with
`auth.getUser`; reward-callback verifies the private URL secret and provider
signature; the reconciliation job verifies its own private token. Clients
cannot invoke the grant RPC or read/write its table directly.

Configure these Supabase Edge Function secrets:

| Secret | Value |
| --- | --- |
| `FREE_REWARDS_ENABLED` | `true`, existing global rewards switch |
| `LEVELPLAY_ADS_ENABLED` | `false` until setup and device checks are complete |
| `LEVELPLAY_TEST_USER_IDS` | Optional comma-separated account UUIDs allowed to test while live ads are disabled |
| `LEVELPLAY_APP_KEY_IOS` | iOS app key |
| `LEVELPLAY_APP_KEY_ANDROID` | Android app key |
| `LEVELPLAY_REWARDED_AD_UNIT_IOS` | iOS rewarded unit ID |
| `LEVELPLAY_REWARDED_AD_UNIT_ANDROID` | Android rewarded unit ID |
| `LEVELPLAY_REWARDED_PLACEMENT` | `EarnCredit` |
| `LEVELPLAY_PRIVATE_KEY` | Private key configured in LevelPlay S2S settings |
| `LEVELPLAY_CALLBACK_SECRET` | Independent random private token, at least 32 bytes |
| `LEVELPLAY_REPORT_SECRET_KEY` | LevelPlay reporting API secret key |
| `LEVELPLAY_REPORT_REFRESH_TOKEN` | LevelPlay reporting API refresh token |
| `IPINFO_TOKEN` | Backend-only IPinfo Lite token for Android ad connection country checks |
| `PROXYCHECK_API_KEY` | Backend-only proxycheck.io key for iOS VPN and proxy detection |
| `LEVELPLAY_REVENUE_JOB_SECRET` | Independent random private token for the scheduled report importer |
| `LEVELPLAY_REVENUE_PIPELINE_READY` | `false` until actual reports, scheduled reconciliation, and device flows have been checked |
| `LEVELPLAY_REVENUE_STAGING_ENABLED` | `false` except for allowlisted staging accounts |

App keys and ad unit IDs are public configuration returned only to capable mobile
clients. The S2S private key and URL secret stay exclusively on the server.

Configure the S2S callback URL on each LevelPlay app. Replace the private token
marker; retain LevelPlay's square-bracket macros:

```text
https://xglkynabkhbusmgsnnga.supabase.co/functions/v1/reward-callback?provider=levelplay&key=YOUR_LEVELPLAY_CALLBACK_SECRET&user_id=[USER_ID]&event_id=[EVENT_ID]&rewards=[REWARDS]&app_key=[APP_KEY]&placement_name=[PLACEMENT_NAME]&ad_network=[AD_NETWORK]&auction_id=[AUCTION_ID]
```

Enable the S2S private key so LevelPlay appends `timestamp` and `signature`. Its
documented signature is MD5(timestamp + event ID + decoded user ID + rewards +
private key). The SDK automatically supplies `dynamicUserId`, the reservation
UUID with hyphens removed. Confirm all names in the dashboard callback preview.
The app key, placement, provider user and reserved attempt must match. Only the
exact signed reward value `1` is accepted. HTTP 200 with `EVENT_ID:OK` acknowledges
successful settlement and identical retries.

The dashboard callback tester does not create a reward reservation and therefore
cannot mint a credit. For setup, use a separate test account and a reservation
created by the updated app; use the same signed payload and dynamic ID shown by
the test completion. Do not expose callback URLs in logs or screenshots.

## Reward lifecycle and limits

The app loads an ad before enabling “Watch an ad · Earn progress.” A tap reserves
one daily start. The signed provider completion callback marks the reservation
complete, but does not credit the account. The SDK impression callback is stored
as diagnostic data only; it is client supplied and never determines progress.
A server importer obtains LevelPlay impression reports and matches each row to a
single completed reservation by account, app, ad unit, placement, network and
impression time. An unmatched or ambiguous impression stays pending for review;
the documented report has no completion event ID or auction ID. Confirm the real
report format and user-ID mapping with your LevelPlay account before activation.

For matched entries, the importer adds the reported USD revenue in billionths of
a dollar. Every 130,000,000 units earns a credit; any remainder stays in the
ad wallet. Repeated report entries and callbacks cannot add progress twice. Some
provider values are estimates and cannot guarantee your actual cash payout. A
reservation started under the earlier one-credit rule retains that promise.
The ad and survey progress wallets are separate.

A definite display failure cancels the reservation and releases its slot. Closing
or skipping never cancels it, because the provider's reward event may arrive
later. Skipped, interrupted and abandoned starts count toward the daily budget;
this is disclosed before playback. An unconfirmed start holds the next ad for
up to ten minutes from the start, then the user can use a remaining daily slot
if no other timer is active. A late valid callback
still honors its original reservation and original UTC day's budget, even after
new ads are disabled. Event tombstones survive account deletion to prevent replay.

The server stores the completion-group counter and pacing deadlines per account
in `levelplay_ad_pacing`. A new signed completion advances the counter; every
fifth completion starts a 10-minute cooldown and resets the counter to zero.
Closing the ad calls `ad-closed` to record its end. The 15-second wait (or the
fifth ad's 10-minute cooldown) starts from the later of server receipt of closure
and completion. Repeated closure/completion events do not restart timers. A
closed but unconfirmed ad still waits for confirmation or the pending timeout.
These waits survive app restarts, changing devices, and midnight UTC. The daily
start budget alone resets at midnight. Existing completions before this
migration are not retroactively added to a new completion group.

The button displays a live countdown using server time plus monotonic elapsed
time. Once its deadline expires and no completion is pending, the client loads
the next ad once; a no-fill response requires a manual retry. Each ad requires
the user's own tap. There is no automatic five-ad playback loop.

LevelPlay's initialization user is tied to the signed-in account. After switching
accounts in the same process, restart the app before watching another rewarded
ad. Surveys and other app features remain available. This avoids assigning a
reward to the previous account when SDK initialization is reused.

## Report reconciliation and rollout

The daily job runs at **10:30 UTC** (18:30 in Malaysia) and retries report dates
4–13 days old for each configured platform. LevelPlay updates a day's revenue
report for two days. The importer waits until both the impression's day and the
following UTC day are past that revision window, so it can detect ambiguous
impressions around midnight. A successfully matched completed ad normally
appears in progress about **3½–4½ days after the ad**, after the daily job; an
unavailable report, late callback, failed match, or manual review can take longer.
There is no promise of next-day progress in this configuration.

The migration schedules `levelplay-revenue-reconciliation` when `pg_cron` and
`pg_net` are installed. The job remains inactive until these Vault secrets are
created:

- `levelplay_revenue_cron_token`: the same private value as the Edge Function's
  `LEVELPLAY_REVENUE_JOB_SECRET`.
- `levelplay_revenue_anon_key`: the project's public Supabase API key.

Set the LevelPlay reporting API credentials as Edge secrets, never in the mobile
app. Inspect the actual downloaded CSV before rollout: the importer requires the
account UUID supplied at SDK initialization, UTC impression timestamp, rewarded
ad format, mediation ad-unit ID, placement, ad network and revenue. Rows that
cannot be uniquely associated with one completed reservation are not settled.
Matching uses a bounded reservation window, not a provider event ID. Verify that
this mapping is supported by the real report and monitor unmatched completed
reservations and failed jobs; resolve discrepancies before offering live ads.
The importer deliberately rejects unexpected report columns, downloads outside
LevelPlay's documented S3 host, and multiple candidate impressions. Repeated
runs cannot add progress twice. The job downloads each report only while it is
available in LevelPlay's 14-day window, so investigate failures promptly.

The timing rules require app client capability version 4. Older app versions cannot
start new ads after rollout, while previously started fixed-reward reservations
remain eligible for their original credit. Before enabling ads, verify provider
policies for variable progress and delayed settlement, set up consent and network
accounts, verify real report attribution on physical devices, provision both
Vault secrets, and monitor scheduled-job responses. Keep
`LEVELPLAY_REVENUE_PIPELINE_READY=false` until those checks pass. To test before
the live launch, set `LEVELPLAY_REVENUE_STAGING_ENABLED=true` and allow only a
staging account with `LEVELPLAY_TEST_USER_IDS`. Set
`LEVELPLAY_REVENUE_PIPELINE_READY=true` and enable `LEVELPLAY_ADS_ENABLED`
only after the whole flow works. The actual network and reported earnings may
vary, and a $0.13 reported threshold does not guarantee $0.13 in final cash.

## References

- [React Native integration](https://docs.unity.com/en-us/grow/levelplay/sdk/react/plugin-integration)
- [Rewarded ads](https://docs.unity.com/en-us/grow/levelplay/sdk/react/rewarded-ads-integration)
- [Server callbacks](https://docs.unity.com/en-us/grow/levelplay/platform/settings/server-to-server-callback)
- [Privacy settings](https://docs.unity.com/en-us/grow/levelplay/sdk/react/regulation-advanced-settings)
- [Google rewarded-ad policies](https://support.google.com/admanager/answer/7496282)
