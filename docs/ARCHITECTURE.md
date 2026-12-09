# How Synapse works

For the tech team: what runs where, how a message becomes a task, how privacy is enforced, and where each piece of code lives.

## Services

```
                Internet
                   │  443/80
               ┌───▼───┐
               │ caddy │  HTTPS (Let's Encrypt), reverse proxy
               └───┬───┘
                   │
               ┌───▼───┐  Next.js 16: pages, JSON API, Slack/WhatsApp webhooks
               │  web  │──────────────┐
               └───┬───┘              │ queues jobs
                   │                  ▼
   ┌──────────┐    │             ┌────────┐
   │ postgres │◄───┼─────────────│ redis  │ BullMQ queues
   └────▲─────┘    │             └───▲────┘
        │      ┌───▼────┐            │
        ├──────│ worker │────────────┘   Claude, Gmail poll, Slack/WhatsApp events, schedules
        │      └────────┘
        │      ┌───────────┐
        └──────│ wa-bridge │  WhatsApp linked device, read-only (Baileys 7.2.0)
               └───────────┘
```

All services are in [`docker-compose.yml`](../docker-compose.yml); images come from one multi-stage [`Dockerfile`](../Dockerfile). Only Caddy is exposed. `migrate` runs before `web`, `worker` and `wa-bridge` start, and applies [`packages/db/migrations`](../packages/db/migrations) in order.

## Code map

| Path | What |
| --- | --- |
| `apps/web/app/page.tsx` | Sign-in page, or the app when signed in |
| `apps/web/app/ui/` | All screens: `App.tsx` (tabs Today, Board, Review, Ask, Apps), `TaskSheet.tsx` (task detail and reply), `Apps.tsx` (tools, people), `Accounts.tsx` (admin), `WhatsAppLink.tsx`, `AuthForms.tsx`, `dnd.tsx` (drag and drop engine), `Capture.tsx` |
| `apps/web/app/api/` | JSON API. One folder per route; see the table below |
| `apps/web/lib/session.ts` | Signed session cookie; every request re-checks the user in the database |
| `apps/web/lib/api.ts` | `authed()` wrapper (session + workspace transaction), `readJson()`, `failure()` (safe error answers), task SQL columns |
| `apps/web/lib/auth.ts`, `lib/admin.ts` | Sign-in helpers, `asAdmin()` |
| `apps/web/proxy.ts` | Blocks cross-site requests to `/api` (webhooks exempt) |
| `apps/web/next.config.ts` | Security headers and Content-Security-Policy |
| `apps/worker/src/index.ts` | Queue workers and schedules (Gmail poll every 2 min, minute tick, hourly cleanup, 15-min retry of stuck messages) |
| `apps/worker/src/pipeline.ts` | Message → noise filter → task extraction → duplicate check → tasks |
| `apps/worker/src/gmail.ts`, `slack.ts`, `whatsapp.ts` | Per-source intake |
| `apps/wa-bridge/src/` | WhatsApp linked-device bridge: `index.ts` (sessions), `filter.ts` (what may be read), `ingest.ts` |
| `packages/ai/src/index.ts` | Every Claude call: filter, extract, duplicate, draft reply, answer question |
| `packages/integrations/src/` | Google, Slack, WhatsApp clients; `reply.ts` (reply on the original channel); `priority.ts` (learning today list); `accounts.ts` (passwords, tokens, rate limits); `mailer.ts`; `store.ts` (encrypted connections, routes); `crypto.ts`; `errors.ts` |
| `packages/db/src/` | `withWorkspace`, `withUser`, `withAssignee`; `migrate.ts`, `seed.ts`, `admin.ts` (server CLI) |
| `packages/db/migrations/` | Schema, row-level security policies, grants |
| `e2e/` | End-to-end tests: `steps.mjs` (API, privacy, integrations), `accounts.mjs`, `ui.mjs` (browser, drag and drop), `fake-claude.mjs` (fakes Claude, Slack, Google, Gmail, WhatsApp) |
| `deploy/` | `Caddyfile`, `seed.json` (Pinaca workspace and people), `slack-app-manifest.yml` |

### API routes

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Database up, worker and bridge heartbeats |
| `POST /api/auth/login`, `/logout`, `/forgot`, `/reset`, `/accept` | Accounts |
| `GET /api/auth/google/start`, `/callback` | Connect Gmail and Calendar (`?account=` reconnect, `?another=1` extra account) |
| `GET /api/auth/slack/start`, `/callback` | Connect Slack as yourself |
| `POST /api/slack/events` | Slack Events API webhook (signature checked) |
| `GET/POST /api/whatsapp/webhook` | WhatsApp Business webhook (signature checked) |
| `POST /api/whatsapp/connect` | Save WhatsApp Business bot credentials |
| `GET/POST /api/whatsapp/bridge` | Link/unlink WhatsApp groups, QR, group choices |
| `GET /api/tasks/list` | Everything the app shows: today order, board, people, connections |
| `POST /api/tasks` | Quick capture (text or dictation) |
| `PATCH /api/tasks/:id` | Edit status, owner, priority, area, due date, title |
| `POST /api/tasks/:id/draft`, `GET/POST /api/tasks/:id/reply` | Draft with Claude, preview recipients, send on the original channel |
| `POST /api/today/reorder` | Save today's order; trains the priority model |
| `POST /api/board/move` | Kanban move |
| `POST /api/ask` | Questions in plain English |
| `GET/POST /api/assigned` | Tasks others gave you, and their status |
| `POST/PATCH /api/people` | People you work with (muted flag) |
| `DELETE /api/connections` | Disconnect a tool |
| `/api/admin/invite`, `/api/admin/users` | Admin: invites and account actions |

## From message to task

1. **Intake.** Gmail is polled every 2 minutes (`apps/worker/src/gmail.ts`). Slack pushes events to `/api/slack/events`, which fans each event out to every private space connected to that Slack team, as one job per space (`apps/worker/src/slack.ts`). WhatsApp Business pushes to `/api/whatsapp/webhook`. The bridge reads watched groups directly. Quick capture posts to `/api/tasks`.
2. **Relevance (Slack).** Each person's own Slack token decides what they can see: their DMs and group DMs, channel messages that mention them, and their own channel messages that hand out work. Everything else is dropped before storage.
3. **Store.** The message goes into `raw_messages` (status `pending`), with `reply_meta` describing exactly where a reply must go. A repeated delivery is ignored (unique external id).
4. **Noise filter** (`AI_MODEL_FAST`): newsletters, FYIs, notifications and chatter are marked `filtered`.
5. **Extraction** (`AI_MODEL_MAIN`): title, owner, waiting on, due date, priority, work or personal, tags, confidence. Message text is fenced and the model is told never to follow instructions inside it.
6. **Duplicates:** a trigram search finds similar open tasks; the fast model decides. Duplicates are linked to the existing task (shown as "+1 source").
7. **Write.** All tasks from one message are written in a single transaction together with the message's status change, so a retry never doubles anything. Tasks for someone else, or with low confidence, land as `suggested` (Review tab): **Synapse never assigns work on its own**.
8. **Failures.** Jobs retry 5 times with backoff. If Claude is down longer, a 15-minute sweep re-queues pending messages for up to 3 days.

## Replies on the original channel

`packages/integrations/src/reply.ts`, previewed by `GET /api/tasks/:id/reply` before sending:

- **Gmail:** reply-all in the same thread. To = Reply-To or From; Cc = original To and Cc, minus you, no duplicates. If you sent the last message, it goes to your original recipients. Header injection is stripped; non-ASCII names are encoded.
- **Slack:** always as the person (their user token), in the same channel. In a channel it replies in the message's thread; in a DM, in the conversation (or its thread).
- **WhatsApp Business bot:** reply to the person, quoting their message (within WhatsApp's 24-hour window).
- **WhatsApp groups (bridge):** never sent by Synapse. The app shows the text to copy and a link to open WhatsApp; you press send yourself. The bridge's send function is disabled in code and a test fails if any send call appears.

When access is revoked (Slack token revoked, Google `invalid_grant` or 401, WhatsApp token expired), the connection is marked `reconnect`: Apps shows **Needs reconnecting** with a **Reconnect** button, other tabs show a banner, and intake from it pauses until reconnected.

## Privacy model

- **One private space (workspace) per person.** Created when they accept their invite. Founders and employees alike.
- **Row-level security** on every tenant table, with `FORCE ROW LEVEL SECURITY`. The app connects as `ftm_app`, which cannot bypass it. Every query runs inside:
  - `withWorkspace(id)` → sets `app.workspace_id`: only that space's rows.
  - `withUser(id)` → sets `app.user_id`: only that user's memberships (used at sign-in).
  - `withAssignee(email)` → sets `app.user_email`: only **work** tasks in any space whose owner is a person with that email (not the space's owner, not suggested or dismissed). This is the "Given to you by others" list. Personal tasks never qualify.
- **Shared Slack team:** every person installs Slack for themselves; events are fanned out per space and filtered with that person's own token, so a co-founder never receives your DMs.
- **WhatsApp:** a Business number belongs to exactly one space (unique index). Bridge keys are stored per space in the `wabridge` volume (mode 700) and deleted on unlink or account deletion.
- **Secrets:** connected-account tokens are encrypted with AES-256-GCM (`ENCRYPTION_KEY`) before they reach the database. Passwords use scrypt. Invite and reset tokens are stored only as SHA-256 hashes and travel in the URL fragment (never sent to the server in logs or referrers).
- **Admins** manage accounts but cannot read anyone's tasks or messages.

Tests in `e2e/steps.mjs` try every cross-space read and write (the other founder, an assignee, a removed member) and must all be refused.

## Accounts and sessions

- Email + password only; no public sign-up. Invites (3 days) and resets (30 minutes from "forgot", 24 hours from an admin) are one-time.
- Session cookie: signed, HttpOnly, SameSite=Lax, Secure on HTTPS, 14 days. On every request the server re-checks: account active, password set, session version unchanged, still a member of the space. Reset, disable, admin changes and "sign out everywhere" bump the session version, ending all sessions at once.
- Rate limits in `auth_attempts`; unknown emails take as long as real ones (dummy hash).
- `proxy.ts` refuses cross-site API calls (Origin / Sec-Fetch-Site); CSP, `X-Frame-Options: DENY`, no `X-Powered-By`.

## Today list that learns

`packages/integrations/src/priority.ts`. Each task has features (overdue, due today, priority, waiting on someone, age, source...). A small logistic model scores them; your drags are pairwise training examples ("A above B"), so the default order drifts towards how you actually work. Your manual order for today is always shown exactly as you left it. Removing a task from today keeps it off until tomorrow. Weights are per space (`workspaces.priority_model`).

## Database tables

| Table | Holds |
| --- | --- |
| `workspaces` | Private spaces: name, time zone, digest hour, priority model |
| `users`, `memberships` | Accounts and which space they own |
| `people` | People tasks can be assigned to (muted flag, email, WhatsApp number) |
| `connections` | Connected Gmail/Slack/WhatsApp accounts, credentials encrypted; status `active` or `reconnect` |
| `routes` | Outside account → space(s), for webhooks (no content) |
| `raw_messages` | Incoming messages and where replies go |
| `tasks`, `task_sources`, `task_events` | Tasks, the messages behind them, history |
| `wa_bridge`, `wa_groups` | WhatsApp link state and watched groups |
| `auth_tokens`, `auth_attempts`, `admin_audit` | Invites/resets (hashed), rate limiting, admin log |
| `heartbeats` | Worker and bridge liveness for `/api/health` |

## Settings

Every setting is in [`.env.example`](../.env.example) with a comment. Test-only overrides (`*_GRAPH_URL`, `SLACK_API_URL`, `GOOGLE_TOKEN_URL`, `GMAIL_API_URL`, `ANTHROPIC_BASE_URL`) point integrations at the fakes in `e2e/fake-claude.mjs`; never set them in production.
