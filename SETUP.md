# Our Private Space — setup

## Private passcode and session
The shared passcode is `YANIFER2007`. The same value is currently hard-coded in the server source as the HMAC signing key, per the requested setup, so no Vercel passcode or session-secret environment variables are needed. The server issues an HTTP-only, Secure, SameSite=None cookie that lasts 30 days; use **Lock now** to clear it. The same passcode grants access to anyone who knows it.

The value is visible in the Git history while the repository is public. Keep the GitHub repository private as planned; if it has been public, treat the passcode as exposed and change it before relying on the app for sensitive content. Never move it into a `VITE_*` variable.

## Anniversary date
Set `VITE_ANNIVERSARY_DATE` to the relationship start date in `YYYY-MM-DD` format. The current display fallback is `2024-06-15`; this is a public display setting, not a credential.

## Data and private photos
Shared items and uploaded photos are stored in the MySQL `couple_content` record and are returned only to requests with a valid signed session. The memory form accepts JPEG, PNG, or WebP files, compresses them in the browser to JPEG (up to 1280 px and 180 KiB per image), and limits stored photo content to 2 MiB total for the couple. Images stay in the database and are not copied into the Git repository or public web build.

Persistent storage requires a MySQL `DATABASE_URL` that the deployed backend can reach. For Vercel, configure a database service and its `DATABASE_URL` in that Vercel project; Vercel does not inherit the Manus-managed database connection. Without a reachable database, sign-in can work, but saved memories and photos cannot persist. The storage limit is an app-level cap, not an allocation of a separate storage bucket.

## Local development
Install with `pnpm install`, provide a MySQL `DATABASE_URL`, then run `pnpm db:migrate` and `pnpm dev`. The app sends `noindex, nofollow, noarchive` metadata. Search engine directives are a request to crawlers, not an access-control mechanism; the server-side passcode check protects application data.

## Deploying on Vercel
Import this GitHub repository into Vercel and deploy `main`. `vercel.json` builds the Vite frontend and bundles the API's internal TypeScript modules into the single `api/index.js` ESM function; rewrites send `/api/*` requests through it. The browser still calls the usual `/api/trpc/...` URLs.

Configure `DATABASE_URL` in the Vercel Production environment for durable shared data and photo uploads. Set `VITE_ANNIVERSARY_DATE` if you want a date other than the fallback. Redeploy after changing Vercel environment variables. Keep the repository private because the passcode and session-signing key are intentionally in the source as requested.
