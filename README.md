# Founder Task Manager

Pulls tasks out of Gmail, Slack and WhatsApp with Claude, keeps one master list (mirrored to Google Sheets), and keeps the founder and their team on top of it. Built multi-tenant from day one so it can be offered to other founders.

Plan and architecture: see the project's plan document.

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js app and installable phone app (PWA), plus webhook endpoints |
| `apps/worker` | Background jobs: message pipeline, schedules (digest, weekly review), syncs |
| `packages/db` | Postgres schema, migrations, and `withWorkspace()` tenant-scoped access |
| `packages/ai` | Claude calls: noise filter, task extraction, duplicate judging |
| `deploy/` | Caddy config (automatic HTTPS) |

## How tenancy works

Every tenant-owned table has a `workspace_id` column and a Postgres row-level security policy. The app connects as the restricted `ftm_app` role and runs every query inside `withWorkspace(id, fn)`, which sets `app.workspace_id` for that transaction. A query that forgets its filter sees nothing rather than another founder's data.

## Message pipeline

1. A webhook or poller saves the message to `raw_messages` (status `pending`) and queues it.
2. Noise filter (`AI_MODEL_FAST`) drops FYIs, newsletters and chatter.
3. Extraction (`AI_MODEL_MAIN`) returns structured tasks: title, owner, due date, priority, tags, confidence.
4. Duplicate check: a trigram search finds similar open tasks, and the fast model decides if one is the same work. Duplicates are linked, not re-created.
5. Low-confidence tasks, or tasks assigned to someone else when auto-assign is off, land as `suggested` for one-tap review.

Both models default to Claude Haiku 5.5 at low effort, the cheapest setup, for testing. Raise them with `AI_MODEL_MAIN`, `AI_EFFORT_MAIN` and friends in `.env` (see `.env.example`).

## People and alerts

People marked `muted` can be assigned tasks but never receive a message or email. Every notifier must check this before sending. During testing only the owner is unmuted.

Seed the first workspace and its people (safe to re-run):

```bash
docker compose run --rm migrate node dist/seed.js /seed.json   # with deploy/seed.json mounted at /seed.json
```

## Running it

Requirements: a Linux server with Docker, and a domain name pointing at it.

```bash
cp .env.example .env      # fill in the values
docker compose up -d --build
```

`migrate` runs first and applies the schema; then `web`, `worker`, Postgres, Redis and Caddy start. Caddy fetches an HTTPS certificate for `DOMAIN` automatically.

Local development without Docker:

```bash
pnpm install
pnpm build
DATABASE_OWNER_URL=postgres://... APP_DB_PASSWORD=... pnpm migrate
pnpm --filter @ftm/web dev
```

## Status

Phase 1 in progress: schema, tenancy, AI pipeline and deployment skeleton are in place. Gmail and Slack connectors, the master Sheet sync and the app screens come next.
