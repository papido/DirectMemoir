# Turnstile for Supabase Auth

Supabase Auth already has Cloudflare Turnstile enabled. The app now opens a
challenge before anonymous guest sign-in, email sign-in, and new email sign-up.
Each attempt obtains a fresh token, which the app sends as `captchaToken` in that
Supabase Auth request. Cancelled or invalid challenges do not call Auth. Existing
sessions refresh without another challenge, and linking an email to an already
authenticated guest uses `updateUser`, not a new sign-up.

Publish [the challenge page](../privacy-policy/turnstile/index.html) as
`https://recipeflow.top/turnstile/`. It now lives at
`turnstile/index.html` in the `privacy-policy` Cloudflare Pages source folder. It contains
the public Turnstile site key supplied for `recipeflow.top`; the secret key
stays in Supabase Auth's CAPTCHA settings. The app defaults to this HTTPS URL.
If the page path changes, set `EXPO_PUBLIC_TURNSTILE_PAGE_URL` in the EAS build
environment and rebuild. This variable contains a public URL, not a secret.
The challenge page was deployed to the existing `directmemoir` Pages project on
23 September 2026. The app checks for a page marker and shows an error if a
later deployment removes or moves it.
The Pages project also has Git integration. Keep this new file in the repository
when you next push the Pages source; a Git deployment from an older revision may
replace the manual deployment.

Before releasing a build, open the page through the guest button on a physical
device. It should show the Cloudflare challenge and return to DirectMemoir; a
successful sign-in creates a Supabase anonymous session. Check email sign-in and
email sign-up the same way. A missing page or cancelled challenge must leave the
user signed out. If the challenge loads but Supabase rejects the token, check
that the Turnstile widget allows `recipeflow.top` and that Supabase Auth holds
the matching secret key.

The Turnstile token is single-use and expires after five minutes, so the app
requests a new one for each Auth operation. OAuth through Apple and Google uses
the provider's browser sign-in flow. CAPTCHA applies to the guest and email
credential forms here.

References: [Supabase Auth CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha),
[Cloudflare Turnstile on mobile](https://developers.cloudflare.com/turnstile/get-started/mobile-implementation/),
and [Cloudflare token lifetime](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/).
