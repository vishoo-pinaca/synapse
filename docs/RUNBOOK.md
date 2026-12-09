# Runbook: symptoms and fixes

Run every command on the server, in the Synapse folder (`cd ~/synapse`). Start with the two checks below; they point at the right section most of the time.

```bash
docker compose ps                                  # is everything running?
curl -s https://tasks.pinaca.org/api/health        # {"ok":true,"database":"ok","worker":"ok","wa_bridge":"ok"}
```

| Health says | Look at |
| --- | --- |
| No answer at all | [Site does not load](#site-does-not-load) |
| `"database":"down"` | [Database](#database-problems) |
| `"worker":"late (...)"` or `"off"` | [Messages do not become tasks](#messages-do-not-become-tasks) |
| `"wa_bridge":"late (...)"` or `"off"` | [WhatsApp groups](#whatsapp-groups-bridge) |

Useful logs:

```bash
docker compose logs --tail 200 web        # pages, API, webhooks, sign-in
docker compose logs --tail 200 worker     # message processing, Claude, Gmail poll
docker compose logs --tail 200 wa-bridge  # WhatsApp link (set WA_BRIDGE_LOG=info in .env for more)
docker compose logs --tail 200 caddy      # HTTPS certificate
```

**Error references.** When the app shows "Something went wrong (reference 3f9a12bc)", the full error is in the web log: `docker compose logs web | grep 3f9a12bc`.

---

## Site does not load

1. `docker compose ps`: if `web` or `caddy` is not running, `docker compose up -d` and check `docker compose logs web caddy`.
2. `web` keeps restarting: usually a missing setting. `docker compose logs web | grep -i "missing\|required"`. Fill it in `.env`, then `docker compose up -d`.
3. `migrate` failed (web never starts): `docker compose logs migrate`. Fix what it reports and run `docker compose up -d` again.

## HTTPS certificate does not work

Caddy gets the certificate on first visit. If the browser shows a certificate warning:

- `nslookup tasks.pinaca.org` must print this server's IP. If you use Cloudflare, set the record to **DNS only**.
- Ports 80 and 443 must be open to the internet (server firewall and cloud security group).
- `DOMAIN` in `.env` must be exactly `tasks.pinaca.org`.
- `docker compose logs caddy | grep -i error` shows the reason. After fixing, `docker compose restart caddy`.

Let's Encrypt limits retries; if you hit "too many failed authorizations", wait an hour.

## Cannot sign in

| Symptom | Fix |
| --- | --- |
| "Email or password is wrong" and they are sure | Admin: **Reset password** in Apps → Accounts, send them the link |
| "Too many tries" | Wait 15 minutes, or reset their password |
| Account disabled | Admin: **Enable** |
| Every admin locked out | Server: `docker compose run --rm migrate node dist/admin.js reset you@pinaca.org` |
| Signed out right after signing in | `PUBLIC_URL` must be `https://tasks.pinaca.org` exactly (the secure cookie needs it), then `docker compose up -d` |
| Everyone signed out at once | `SESSION_SECRET` changed. That is expected after a change; everyone signs in again. |
| Invite or reset email never arrived | Gmail of `MAIL_FROM_ACCOUNT` is not connected or needs reconnecting (Apps). The admin screen always shows the link to copy instead. |
| "This link (or invite) has expired or was already used" | Make a new one (invite again, or Reset password) |

## Messages do not become tasks

1. `docker compose logs --tail 100 worker`.
2. Look for:

| Log line | Meaning | Fix |
| --- | --- | --- |
| `claude ...: 401` / "API key is not working" | Wrong or revoked Claude key | New key from [platform.claude.com](https://platform.claude.com/settings/keys) into `ANTHROPIC_API_KEY`, `docker compose up -d` |
| `claude ...: 400 ... credit` | Out of credit | Top up in the Claude Console billing page |
| `claude ...: 404` | Model name not available to the key | Check `AI_MODEL_MAIN` / `AI_MODEL_FAST` |
| `claude ...: 429` or `529` | Busy or rate limited | Nothing: messages retry automatically, and pending ones are re-queued every 15 minutes for 3 days |
| `gmail ...: access revoked, marked for reconnect` | Google access ended | The person reconnects in Apps (button shows **Needs reconnecting**) |
| `gmail poll failed` | Other Gmail error | Read the rest of the line; often a temporary Google error |
| `requeued N waiting messages` | Earlier failures being retried | Fine |

3. Message was read but marked as noise: that is the filter working. To see why, in the database: `docker compose exec postgres psql -U ftm_owner ftm -c "select subject, filter_reason from raw_messages where status='filtered' order by created_at desc limit 20"`.

4. A task went to **Review** instead of the list: either it was for someone else (Synapse never assigns on its own) or Claude was unsure. Approve it there.

## Slack

| Symptom | Fix |
| --- | --- |
| Event Subscriptions URL not verified | `SLACK_SIGNING_SECRET` must match Basic Information → Signing Secret. `docker compose up -d`, then **Retry** in Slack. |
| DMs arrive, channel messages do not | Add the bot to the channel: `/invite @Synapse`. Only messages that mention the person (or their own messages handing out work) become tasks. |
| Nothing arrives for a new person | They must connect Slack themselves in Apps (each person installs for themselves). |
| Apps shows **Needs reconnecting** | Their Slack token was revoked or they left Slack. **Reconnect**. |
| Reply says "You are no longer in that Slack channel" | They left or were removed; rejoin or reply in Slack directly. |
| "Slack needs reconnecting" when replying | Reconnect in Apps; the old token no longer works. |
| Install fails with `invalid_team_for_non_distributed_app` | They are signing in to a different Slack workspace than the app's. |

## Gmail

| Symptom | Fix |
| --- | --- |
| Google says "Access blocked: Synapse can only be used within its organisation" | Only pinaca.org accounts can connect (Internal app). Use the work account. |
| `redirect_uri_mismatch` | Add `https://tasks.pinaca.org/api/auth/google/callback` in [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients) |
| **Needs reconnecting** | Password changed, access removed at [myaccount.google.com/permissions](https://myaccount.google.com/permissions), or Workspace admin action. **Reconnect**. |
| Reply went to the wrong people | Check the preview in the task (it shows To and Cc before sending). Report the case with the task: the rules are in `replyAllRecipients` in `packages/integrations/src/google.ts`, covered by unit tests. |
| Old emails missing | On first connect only the last day of the inbox is read, by design. |

## WhatsApp groups (bridge)

| Symptom | Fix |
| --- | --- |
| QR never appears | `docker compose logs wa-bridge`. Is the container running? `docker compose up -d wa-bridge` |
| Status "logged out" | The device was removed on the phone, or WhatsApp ended the link. **Link** again and scan. |
| Groups list empty | Wait a minute after linking; WhatsApp sends the list shortly after. |
| A group's messages do not appear | Is the group ticked? Only text messages become tasks (voice notes and images are skipped). |
| Bridge keeps reconnecting | Phone offline for long, or network issues; it backs off by itself. If it persists, **Unlink** and link again. |

Upgrading Baileys is a deliberate change: the version is pinned in `apps/wa-bridge/package.json`. Test with a non-critical number first.

## WhatsApp Business bot

| Symptom | Fix |
| --- | --- |
| Meta webhook verification fails | `WHATSAPP_VERIFY_TOKEN` in `.env` must equal the one typed in Meta; `docker compose up -d` |
| Messages not arriving | Meta app → WhatsApp → Configuration: subscribed to `messages`? `WHATSAPP_APP_SECRET` correct (else the log shows `bad signature`)? |
| "access token stopped working" | Make a new system-user token (no expiry), **Disconnect** the bot in Apps and connect again |
| Reply refused: "over 24 hours since they last wrote" | WhatsApp rule: after 24 hours only templates are allowed. Reply in WhatsApp yourself. |
| "This WhatsApp number is already connected by someone else" | One number belongs to one person's space. The other person disconnects it first. |

## Database problems

```bash
docker compose logs --tail 100 postgres
df -h                         # full disk is the most common cause
docker compose restart postgres
```

Connect for inspection (owner role, bypasses privacy rules: handle with care, read only):

```bash
docker compose exec postgres psql -U ftm_owner ftm
```

### Restore a backup

This replaces all current data.

```bash
docker compose stop web worker wa-bridge
docker compose exec -T postgres psql -U ftm_owner -d postgres -c "DROP DATABASE ftm WITH (FORCE)" -c "CREATE DATABASE ftm OWNER ftm_owner"
gunzip -c ~/backups/synapse-2026-12-20.sql.gz | docker compose exec -T postgres psql -U ftm_owner ftm
docker compose up -d
```

The `.env` used must have the same `ENCRYPTION_KEY` as when the backup was made, or connected accounts cannot be decrypted (everyone would need to reconnect their tools).

## Moving to a new server

1. On the old server: take a backup (see DEPLOY.md, Part 9) and copy `.env`.
2. Optionally copy the WhatsApp link keys: `docker run --rm -v synapse_wabridge:/d -v $PWD:/b alpine tar czf /b/wabridge.tgz -C /d .` (otherwise people re-link WhatsApp).
3. On the new server: DEPLOY.md Parts 1 to 3 with the same `.env`, then restore the backup and change DNS.

## Running out of disk

```bash
docker system df
docker image prune -f          # old images after updates
docker builder prune -f        # build cache
```

Stored messages older than needed can be pruned later; tasks keep their own copy of what matters.

## Reporting a bug to the team

Include: what you did, what you expected, the error text (with its reference), the time, and the relevant log lines (`docker compose logs --since 30m web worker`). Never paste `.env` or tokens.
