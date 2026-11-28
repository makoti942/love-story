# Our Private Space — setup

## Private passcode and session
Set `COUPLE_PASSCODE` as a protected project/server secret (not a browser variable). Set `SESSION_SECRET` to a long random value (at least 32 random bytes); if unset the app uses the platform's server-only `MANUS_JWT_SECRET` for signing. The shared passcode is verified on the server, never sent to the client except in the unlock request, and the session cookie is HttpOnly, Secure, SameSite=None, and expires after 30 days. Use **Lock now** to revoke the browser cookie. The passcode gate is for the couple's shared use; anyone you give the passcode to can enter.

The default source fallback for both `SESSION_SECRET` and `COUPLE_PASSCODE` is `YANIFER2007`; protected server environment values override these defaults. Because the GitHub repository is public until you make it private, the fallback is visible in its source history. Never put secrets in `VITE_*` variables.

## Anniversary date
Set `VITE_ANNIVERSARY_DATE` to the relationship start date in `YYYY-MM-DD` format. The current display fallback is `2024-06-15`; customize it in the project's public frontend environment configuration. This date is not a credential.

## Data and media
Shared item records are kept in the managed MySQL database. The application only returns content to a request holding a valid signed session. Configure `DATABASE_URL` through the managed database settings. Don't put private media in the public web build. For production uploads, connect server-authorized uploads to private object storage and retain ownership/asset records; gallery examples currently demonstrate the visual treatment using sample images.

## Local development
Install with `pnpm install`, provide a MySQL `DATABASE_URL` and `COUPLE_PASSCODE`, then run `pnpm db:migrate` and `pnpm dev`. The app sends `noindex, nofollow, noarchive` metadata. Search engine directives are a request to crawlers, not an access-control mechanism; the server-side passcode check protects application data.

## Deploying on Vercel
Import the GitHub repository into Vercel and use the included `vercel.json` (Vite static output plus an `/api` catch-all serverless function). Configure these environment variables in Vercel for Production and Preview as needed:

- `COUPLE_PASSCODE`: the shared passcode.
- `SESSION_SECRET`: a private random signing secret; use at least 32 random bytes.
- `DATABASE_URL`: a MySQL connection string reachable from Vercel. Vercel does not inherit the Manus-managed database URL; provide a database service accessible from your Vercel deployment.
- `VITE_ANNIVERSARY_DATE`: relationship start date in `YYYY-MM-DD` format (public frontend setting; never place secrets in `VITE_*`).

Redeploy after adding variables. The Vercel function persists app content to MySQL and issues secure HTTP-only cookies. Confirm the Vercel project deploys `main` before relying on production. Do not use publicly accessible storage URLs for couple photos or videos.
