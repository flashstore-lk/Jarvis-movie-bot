# J.A.R.V.I.S. Movie Console

Private CineSubz movie search and WhatsApp delivery console.

## Architecture

- **Vercel:** Next.js website, protected by HTTP Basic Authentication.
- **Supabase:** destination settings, durable download queue, job history, pairing status, and encrypted Baileys auth records.
- **GitHub Actions:** a separate Worker repository (`masterhub206-wq/jarvis-worker`) performs one delivery run per queued movie job.
- **WhatsApp:** pairing and website-initiated media delivery only. Incoming text commands are not part of this application.

## Deploy the website

1. Upload this repository to `flashstore-lk/Jarvis-movie-bot`.
2. In Vercel, import that repository and set **Root Directory** to `pairing-web`.
3. Add the server-side environment variables from `.env.example` in Vercel. Use a long unique `SITE_PASSWORD`.
4. Add the Supabase schema by running `supabase/schema.sql` in the Supabase SQL Editor.
5. Deploy the website.

## Required server-side environment variables

- `SITE_USER` and `SITE_PASSWORD`: protect the private website and its API routes.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`: server-side database access only.
- `SESSION_SECRET`: the same 32-byte Base64 or 64-character hex key used in the Worker repository; Vercel uses it to encrypt optional pairing-code phone numbers before storing them in Supabase.
- `MOCHI_API_KEY`: CineSubz API access key.
- `WORKER_GITHUB_TOKEN`: fine-grained GitHub token authorized for the Worker repository with Actions write access.
- `WORKER_REPOSITORY`: defaults to `masterhub206-wq/jarvis-worker`.
- `WORKER_BRANCH`: defaults to `main`.
- `WORKER_DELIVERY_WORKFLOW`: defaults to `deliver.yml`.
- `WORKER_PAIRING_WORKFLOW`: defaults to `pair.yml`.

Do not add service-role keys, GitHub tokens, encryption keys, phone numbers, or WhatsApp session data to browser code, screenshots, or Git commits.

## Current implementation notes

- Movie title searches use the CineSubz provider only.
- IMDb identifiers are submitted to the CineSubz search endpoint; there is no TMDB movie-catalog fallback.
- Available delivery qualities are 360p, 480p, 720p, and 1080p.
- The queue is serialized through Supabase RPC functions so only one worker owns the WhatsApp delivery lease at a time.
- WhatsApp pairing and delivery are performed by the separate Worker repository. The Worker workflow files and runner implementation must be deployed before pairing or delivery can succeed.
- GitHub-hosted runners have finite runtime and disk limits; very large media files may fail and must be reported as failed jobs.

## Local development

```bash
cd pairing-web
npm install
npm run dev
```

Use only test destinations and authorized media sources while validating the workflow.
