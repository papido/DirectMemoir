# RevenueCat credit purchases

The app uses native App Store / Play Store purchases. Failed configuration,
missing products, cancelled purchases, and store errors grant no credits.
Sign-in is required before checkout. Configure `EXPO_PUBLIC_REVENUECAT_APPLE_KEY`
(`appl_…`) and `EXPO_PUBLIC_REVENUECAT_GOOGLE_KEY` (`goog_…`) in the build
environment. There is no Test Store key fallback. Use Apple/Google sandbox
purchases with the platform keys for device testing; Expo Go/web checkout is disabled.

## Backend configuration and rollout

1. Apply `20260923082352_revenuecat_verified_credit_grants.sql`.
2. Set the Supabase Edge Function secret `REVENUECAT_WEBHOOK_SECRET` to a strong
   private value. Configure RevenueCat's webhook Authorization header to exactly
   `Bearer <that value>`. Never put this secret in an `EXPO_PUBLIC_` variable.
3. `REVENUECAT_PURCHASE_ENVIRONMENT` defaults to `PRODUCTION`. Set it to `SANDBOX`
   only on a separate testing backend. Each backend accepts exactly one environment.
4. Deploy `revenuecat-webhook`, then release the updated client. Keep JWT verification
   disabled for this webhook: RevenueCat authenticates with the configured header.
5. Configure the credit packs as consumables and enable `NON_RENEWING_PURCHASE`
   webhook deliveries. The dashboard `TEST` event intentionally grants nothing.
6. Verify a sandbox checkout against the test backend: balance increases once;
   replaying the same event or transaction does not increase it again. Confirm a
   sandbox event sent to production leaves the balance unchanged.

The webhook grants only the explicitly listed credit products from APP_STORE or
PLAY_STORE. Unknown products, subscription events, other stores, and mismatched
environments do not grant credits. Missing authorization/configuration fails closed.

The App Store sandbox transactions use `directmemoir_2_credits`, `directmemoir_4_credits`, and
`directmemoir_7_credits`; the corresponding 16-credit ID is
`directmemoir_16_credits`. The iOS client prefers these IDs and accepts the
`2cred`, `4cred`, `7cred`, and `16cred` aliases if they are the products in the
current RevenueCat offering. The webhook and server credit ledger accept both
sets. Add the two-credit consumable products to App Store Connect and Google
Play Console, import them into RevenueCat, then add them to the active offering
using `directmemoir_2_credits` on iOS and `2cred` on Android.

The ledger insert and profile increment run in one database transaction. Both
RevenueCat event IDs and store transaction IDs are deduplicated; missing profiles
cause failure and a retryable webhook response. Only service_role can call the new
purchase RPC. Users can read only their own ledger entries and cannot write them.
The app waits briefly for that ledger entry, refreshes the authoritative balance,
and shows verification pending if the webhook hasn't arrived yet. It never adds
purchased credits optimistically or calls the old grant RPC for checkout.

## Existing installations and credits

The ledger protects transactions processed by the new webhook. It cannot identify
historical purchases that the previous implementation granted without recording
transaction IDs. Do not bulk replay old purchase events without reconciling them.
Previously issued credits are not changed by this migration.

Older app builds still contain the direct purchase grant and fake-success paths.
Require the updated build before treating the rollout as complete. The guest
generation migration in [rollout.md](rollout.md) revokes client access to
`grant_purchased_credits` and moves generation refunds to server-side settlement.
Automatic purchase refund/chargeback reversals are not implemented.

References: [RevenueCat webhooks](https://www.revenuecat.com/docs/integrations/webhooks)
and [event fields](https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields).
