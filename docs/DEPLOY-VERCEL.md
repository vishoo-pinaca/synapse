# Deploy on Vercel + Supabase + Railway

An alternative to [DEPLOY.md](DEPLOY.md) (one server with Docker Compose). Vercel runs only the web app; the parts that must stay running live elsewhere:

| Part | Where | Cost |
|---|---|---|
| Web app (`apps/web`) | Vercel, region `dub1` (Dublin) | Pro for business use |
| Postgres | Supabase, region `eu-west-1` (Ireland) | Free plan is enough |
| Worker, WhatsApp bridge, Redis | Railway, region EU West (Amsterdam) | About $5/month |

Keep the three close together: the web app talks to the database many times per page. To move, change Supabase's region, `regions` in `apps/web/vercel.json`, and Railway's region together (for example `ap-south-1`, `bom1`, Southeast Asia).

Keep production secrets in `.env.production` on your computer (Git ignores it). The same `ENCRYPTION_KEY` and `SESSION_SECRET` must be set on Vercel and Railway.

## 1. Supabase

1. Create a project in the region next to Vercel's (see the table), with a long random database password.
2. Turn off **Settings → Data API**. Synapse does not use it (migration 009 also removes its table grants).
3. Download the SSL certificate (**Settings → Database → SSL**). Put it in `DATABASE_CA_CERT`.
4. Connection strings (use the pooler; the direct address is IPv6 only):
   - `DATABASE_OWNER_URL`: session pooler, port 5432, user `postgres.<project-ref>`
   - `DATABASE_URL`: transaction pooler, port 6543, user `ftm_app.<project-ref>`, password `APP_DB_PASSWORD`
5. Create the tables and the app role, from the repo on your computer:

```bash
pnpm install && pnpm -r build
set -a; . ./.env.production; set +a
node packages/db/dist/migrate.js
node packages/db/dist/admin.js invite you@company.com --admin
```

## 2. Railway

1. New project. Add **Redis** and turn on its public address (Vercel needs it).
2. Add two services from the repo, one replica each (two WhatsApp bridges would fight over the same login), each with the variable `SERVICE` (the Dockerfile builds that image):
   - `worker`: `SERVICE=worker`
   - `wa-bridge`: `SERVICE=wa-bridge`, plus a volume mounted at `/data`
3. Variables for both: the uploaded part of `.env.production` (not `DATABASE_OWNER_URL` or the database passwords), with `REDIS_URL=${{Redis.REDIS_URL}}?family=0` (Railway's internal network can be IPv6 only).

## 3. Vercel

1. Import the repo. Root Directory: `apps/web` (build settings come from `apps/web/vercel.json`).
2. Variables: the uploaded part of `.env.production`, with `REDIS_URL` set to Redis's public address and `DATABASE_POOL_MAX=3`.
3. `PUBLIC_URL` is the production address, e.g. `https://synapse.vercel.app`. Use that address for Slack and Google, never a preview address.

## 4. Slack and Google

- Slack: create the app from `deploy/slack-app-manifest.yml` with the two URLs changed to the Vercel address. Put its Client ID, Client Secret and Signing Secret on Vercel and Railway, redeploy, and check Event Subscriptions shows **Verified**.
- Google: add `https://<vercel address>/api/auth/google/callback` to the OAuth client's redirect URIs.

## Check

`https://<vercel address>/api/health` shows `"worker":"ok"` and `"wa_bridge":"ok"`.
