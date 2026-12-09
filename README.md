# Synapse

Synapse turns the asks buried in Gmail, Slack and WhatsApp into one private task list per person, with Claude doing the reading. Each person sees a priority list for today that learns from how they reorder it, a Kanban board, a review inbox, plain-English questions, and replies that go back on the original channel (same email thread with the right people, same Slack channel and thread, as themselves).

Built for Pinaca first, multi-tenant from day one: every person has a fully private space, enforced by the database.

**Live:** https://tasks.pinaca.org · **Health:** https://tasks.pinaca.org/api/health

## Start here

| I want to... | Read |
| --- | --- |
| Host it on our server, step by step | [docs/DEPLOY.md](docs/DEPLOY.md) |
| Invite people, reset passwords, manage accounts | [docs/ADMIN.md](docs/ADMIN.md) |
| Fix something that is broken | [docs/RUNBOOK.md](docs/RUNBOOK.md) |
| Understand how it works and where code lives | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| See every use case and edge case we handle and test | [docs/USE-CASES.md](docs/USE-CASES.md) |
| Try it on my laptop first | [docs/LOCAL-TESTING.md](docs/LOCAL-TESTING.md) |
| See what changed | [CHANGELOG.md](CHANGELOG.md) |

## Every link in one place

| What | Where | Who has access |
| --- | --- | --- |
| The app | https://tasks.pinaca.org | Invited people |
| Code (private) | https://github.com/ujjawaljain-pinaca/founder-task-manager | Pinaca GitHub |
| Automated tests (CI) | https://github.com/ujjawaljain-pinaca/founder-task-manager/actions | Pinaca GitHub |
| Product plan | https://claude.ai/artifact/LQAk8t3RqdgXuj9hfNzM14 | Ujjawal |
| Screen designs | https://claude.ai/artifact/VTuM52feyD49gBtiRqpVnd | Ujjawal |
| Claude API keys and billing | https://platform.claude.com/settings/keys | Pinaca Claude Console |
| Google OAuth client (Gmail, Calendar) | https://console.cloud.google.com/auth/clients | pinaca.org Google Cloud admin |
| Google APIs enabled | [Gmail](https://console.cloud.google.com/apis/library/gmail.googleapis.com), [Calendar](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com), [Sheets](https://console.cloud.google.com/apis/library/sheets.googleapis.com) | same |
| Slack app | https://api.slack.com/apps (app "Synapse") | Slack admin |
| Slack app definition | [deploy/slack-app-manifest.yml](deploy/slack-app-manifest.yml) | in repo |
| Meta app (WhatsApp Business bot, optional) | https://developers.facebook.com/apps | Meta Business admin |
| Meta system user tokens | https://business.facebook.com/settings/system-users | Meta Business admin |
| WhatsApp groups bridge library | https://github.com/WhiskeySockets/Baileys (pinned 7.2.0) | public |
| DNS for tasks.pinaca.org | pinaca.org DNS provider, A record `tasks` | IT |
| Server | `~/synapse` on the Pinaca server, settings in `~/synapse/.env` | Ops |

Secrets (API keys, client secrets, tokens, passwords) live **only** in `.env` on the server. Never in Git, chat or tickets.

## Repository map

```
apps/
  web/            Next.js app: screens (app/ui), JSON API (app/api), sessions (lib), security (proxy.ts, next.config.ts)
  worker/         Background jobs: message pipeline, Gmail poll, Slack and WhatsApp events, schedules, retries
  wa-bridge/      WhatsApp groups linked device, read-only (never sends)
packages/
  ai/             Every Claude call: noise filter, task extraction, duplicates, reply drafts, questions
  integrations/   Gmail, Slack, WhatsApp clients; replies; learning priority list; accounts; encryption; mailer
  db/             Database migrations, privacy helpers (withWorkspace, withUser, withAssignee), seed, admin CLI
e2e/              End-to-end tests with fake Claude/Slack/Google/WhatsApp; browser tests for drag and drop
deploy/           Caddy (HTTPS), seed data (Pinaca people), Slack app manifest
docs/             Hosting, admin, runbook, architecture, use cases
Dockerfile        Builds web, worker, wa-bridge and migrate images
docker-compose.yml  The whole system on one server
.env.example      Every setting, explained
```

Where to look first, by area:

| Area | Code |
| --- | --- |
| Turning a message into tasks | `apps/worker/src/pipeline.ts`, prompts in `packages/ai/src/index.ts` |
| Gmail intake / reply-all rules | `apps/worker/src/gmail.ts`, `packages/integrations/src/google.ts` (`replyAllRecipients`) |
| Slack intake (who sees what) / replies | `apps/worker/src/slack.ts`, `packages/integrations/src/slack.ts` (`slackRelevant`) |
| Sending replies | `packages/integrations/src/reply.ts` |
| WhatsApp bot / groups bridge | `apps/worker/src/whatsapp.ts`, `apps/wa-bridge/src/` |
| Today list and learning | `packages/integrations/src/priority.ts` |
| Privacy rules | `packages/db/migrations/*.sql` (policies), `packages/db/src/index.ts` |
| Sign-in, invites, resets | `apps/web/app/api/auth/`, `packages/integrations/src/accounts.ts`, `apps/web/lib/session.ts` |
| Admin | `apps/web/app/api/admin/`, `apps/web/app/ui/Accounts.tsx`, `packages/db/src/admin.ts` |
| Screens | `apps/web/app/ui/` |

## Commands

On the server (in `~/synapse`):

```bash
docker compose up -d --build                         # start or update
docker compose ps                                    # status
docker compose logs -f worker                        # watch messages become tasks
docker compose run --rm migrate node dist/admin.js invite someone@pinaca.org [--admin]
docker compose run --rm migrate node dist/admin.js reset someone@pinaca.org
docker compose run --rm migrate node dist/admin.js list
```

For developers (Node 22, pnpm 10, Postgres 17, Redis 7):

```bash
pnpm install
pnpm build            # all packages
pnpm typecheck
pnpm test             # unit tests
```

End-to-end tests need a database, Redis and the fakes; the exact sequence is the `test` job in [.github/workflows/ci.yml](.github/workflows/ci.yml): migrate and seed, start `e2e/fake-claude.mjs`, the worker and `next start`, then `node e2e/steps.mjs` and `node e2e/ui.mjs`. CI also builds the Docker images and starts the whole stack.

## Rules the code keeps

- Never assign work on its own: tasks for others wait in Review for the person's OK.
- Muted people are never messaged or emailed. During testing everyone except Ujjawal is muted.
- WhatsApp group replies are always manual; the bridge cannot send.
- Each person's space is private; database policies enforce it and tests try to break it on every push.
- Every change goes through CI (unit, end-to-end, browser, Docker). Keep it green.

## Making a change

1. Branch from `main`, make the change, add or update a test in `e2e/steps.mjs` or a unit test.
2. Push; wait for both CI jobs to pass.
3. Database change: add a new numbered file in `packages/db/migrations/` (never edit an old one). Tenant tables need `workspace_id`, a policy and `FORCE ROW LEVEL SECURITY`.
4. Add a line to `CHANGELOG.md`.
5. Deploy: on the server `git pull && docker compose up -d --build`.
