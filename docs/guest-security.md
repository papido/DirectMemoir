# Guest access and generation credits

Guests enter without an email or password, but they now receive a Supabase
anonymous-auth session. The server uses that signed session as the user identity;
client-generated UUIDs and request-body user IDs are not trusted.

Before release:

1. Enable Anonymous Sign-Ins in Supabase Auth.
   CAPTCHA protection is disabled; do not require CAPTCHA tokens in Supabase Auth
   unless a matching challenge is added to the client.
2. Enable manual identity linking so guests can attach Apple or Google without
   creating a second account. Add `directmemoir://auth/callback` to allowed redirect
   URLs. Email conversion sends a verification link first; the user sets a password
   from Profile after verification.
3. Follow the coordinated cutover in [rollout.md](rollout.md). Old clients do not
   send authenticated generation request IDs and receive an update-required response.
4. Tune the single row in `generation_limits`. The defaults are 100 requests per
   UTC day across the service and 10 per user per hour. These are cost circuit
   breakers, not product entitlements.
5. Monitor `generation_jobs` for old `reserved` rows and settlement errors. A new
   request recovers reservations older than two hours and refunds them exactly once.

Each scene render or clean video export reserves one server-side credit before
provider work starts. The initial master stitch and up to five re-stitches per
short movie are free and always watermarked. A watermarked save is free; the
Save prompt offers a clean export for one credit. Authentication, membership,
idempotency, and rate limits apply to both choices. Failed metered requests are
refunded atomically. Replaying a request ID returns its recorded result and
does not render or charge twice. Stitch attempts are counted only after a
successful render. The legacy `stitch-film` endpoint is retired so it cannot
bypass the per-movie limit.

Clean exports of a stitched master require the original scene clips. The
current seven-day source-clip cleanup means this choice is available only
while those clips remain; the watermarked master can still be saved later.

The device ID remains an extra welcome-credit signal. AsyncStorage device IDs can
change after reinstall and can be forged by modified clients, so they cannot prove a
physical device. Anonymous authentication, account/hour limits, and the global daily
cap bound abuse. Strong "one trial per physical iPhone" enforcement additionally
requires server-verified Apple App Attest or DeviceCheck; this patch does not claim
to provide device attestation.

Guests cannot buy credits until they link a permanent identity. Conversion keeps
the same Supabase user ID, projects, and balance, so it does not grant another
welcome allowance. Signing into a pre-existing account is a separate merge decision
and currently switches accounts rather than combining balances.

Existing local-only guests have no verifiable server spend record. The upgrade
creates a new anonymous account with zero credits instead of reissuing the trial.
Their old local room IDs and any locally held balance do not move to the new
server identity. This release does not include a recovery path for that data.
