# Changelog

Newest first. Each entry says what changed for people using Synapse and anything the server team must do when updating.

## Unreleased

- **WhatsApp replies update the task:** replying to a message that created a task (in a watched group, a one-to-one chat, or to the bot, including its "Added" confirmation) now updates that task instead of making a new one: done / in progress / waiting, a new due date, a new owner, priority. Only your replies and the task owner's (matched by the WhatsApp number in People) change anything; everyone else's reply is kept on the task as a note. The bot answers "Updated: ...". Migration 010 runs automatically; rebuild `worker` and `wa-bridge`.
- **Gemini as an alternative AI:** set `AI_PROVIDER=gemini`, `GEMINI_API_KEY` and Gemini model ids in `AI_MODEL_MAIN` / `AI_MODEL_FAST`. Same prompts, output checks and error messages as Claude. Claude stays the default; nothing changes for servers that do not set `AI_PROVIDER`.
- **Hosted option: Vercel + Supabase + Railway** ([docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md)). New optional settings `DATABASE_CA_CERT` (TLS to a hosted database) and `DATABASE_POOL_MAX`. Migration 009 runs automatically; on Docker Compose it changes nothing visible.

## 2026-12-09: first release candidate

For people:

- **Accounts:** email and password sign-in; admins invite people (email or copy link), reset passwords, sign people out everywhere, disable, delete, make admin. Forgot-password by email.
- **Private spaces:** every person has their own; people you assign work to see only that task; admins cannot see anyone's tasks.
- **Pick your tools:** Gmail (more than one account), Slack (as yourself), WhatsApp groups (read-only linked device), WhatsApp Business bot. All optional.
- **Replies on the original channel:** email reply-all with the right To and Cc in the same thread; Slack in the same channel and thread, as you; WhatsApp bot; WhatsApp groups stay manual. The recipients are shown before sending.
- **Today list** in your exact order that learns from your drags; **Kanban board**; **Review** inbox (nothing is assigned without your OK); **Ask** in plain English; quick capture by typing or dictation; personal tasks.
- Clear messages when something breaks: lost Slack/Gmail access shows **Needs reconnecting** with a Reconnect button; Claude outages explain themselves; messages are retried for up to 3 days.

For the server team:

- New services: `wa-bridge` (with the `wabridge` volume). New settings: `MAIL_FROM_ACCOUNT`, optional `WA_BRIDGE_*`. See `.env.example`.
- First admin: `docker compose run --rm migrate node dist/admin.js invite ujjawal.jain@pinaca.org --admin`.
- Google is no longer used for sign-in; only the redirect URI `https://tasks.pinaca.org/api/auth/google/callback` is needed.
- Slack app: re-apply `deploy/slack-app-manifest.yml` (new user scopes `channels:read`, `groups:read`, `im:read`, `mpim:read`).
- `/api/health` now reports `worker` and `wa_bridge`.

## 2026-12-08: skeleton

- Multi-tenant database with row-level security, Claude pipeline (noise filter, extraction, duplicates), Gmail poller, Slack install and events, Docker Compose with automatic HTTPS, CI.
