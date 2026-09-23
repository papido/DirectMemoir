# Guest access and generation credits

Guests enter without an email or password, but they now receive a Supabase
anonymous-auth session. The server uses that signed session as the user identity;
client-generated UUIDs and request-body user IDs are not trusted.

Before release:

1. Enable Anonymous Sign-Ins in Supabase Auth.
   CAPTCHA protection also requires the Turnstile page and app flow described in
   [turnstile.md](turnstile.md).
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

Each scene or clean master stitch reserves one server-side credit before provider
work starts. A watermarked master stitch costs zero but still passes authentication,
membership, idempotency, and rate-limit checks. Successful requests are recorded;
failed requests are refunded atomically. Replaying a request ID returns its recorded
result and does not regenerate or charge twice.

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
