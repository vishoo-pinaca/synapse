# Hosting Synapse: step by step

This guide takes you from an empty server to Synapse running at **https://tasks.pinaca.org**, with you signed in as admin and your team invited. Plan on about **90 minutes** the first time, most of it in the Google, Slack and Meta consoles. You can do it in one sitting with your team.

Do the parts in order. Each part ends with a check, so you know it worked before moving on.

| Part | What | Time | Needed? |
| --- | --- | --- | --- |
| 1 | Server, DNS and Docker | 15 min | Yes |
| 2 | Settings file (`.env`) | 10 min | Yes |
| 3 | Start Synapse and make yourself admin | 10 min | Yes |
| 4 | Google (Gmail and Calendar) | 15 min | For Gmail |
| 5 | Slack app | 15 min | For Slack |
| 6 | WhatsApp groups (linked device) | 5 min | For WhatsApp groups |
| 7 | WhatsApp Business bot (Meta) | 30 min | Optional |
| 8 | Invite your team | 5 min | Yes |
| 9 | Backups, updates and monitoring | 10 min | Yes |

**Golden rules**

- Secrets (passwords, API keys, client secrets, tokens) go **only** into the `.env` file on the server. Never paste them into chat, email, Slack or a ticket, and never commit `.env` to Git.
- `ENCRYPTION_KEY` must **never change** after the first start. Everyone's connected accounts are encrypted with it. Store a copy in your password manager.
- During testing, everyone except Ujjawal is **muted**: Synapse never messages or emails them. Unmute people in **Apps → People** only once testing is done.

---

## Part 1: Server, DNS and Docker

### 1.1 The server

Any Linux server works (Ubuntu 22.04 or 24.04 recommended) with:

- 2 CPU, 4 GB RAM, 40 GB disk (enough for a team of 50)
- A public IP address
- SSH access with `sudo`

### 1.2 Open ports 80 and 443

Synapse's web server (Caddy) uses them to get a free HTTPS certificate from Let's Encrypt and to serve the app.

- On the server itself (Ubuntu with `ufw`):

  ```bash
  sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
  ```

- On a cloud provider, also open 80 and 443 in its firewall or security group: [AWS](https://docs.aws.amazon.com/vpc/latest/userguide/security-group-rules.html), [Google Cloud](https://cloud.google.com/firewall/docs/using-firewalls), [Azure](https://learn.microsoft.com/azure/virtual-network/manage-network-security-group), [DigitalOcean](https://docs.digitalocean.com/products/networking/firewalls/).

Nothing else (database, Redis) is ever exposed to the internet.

### 1.3 Point tasks.pinaca.org at the server

In the DNS settings for pinaca.org (wherever the domain is managed: Google Domains/Squarespace, GoDaddy, Cloudflare, Route 53...), add:

| Type | Name | Value | TTL |
| --- | --- | --- | --- |
| A | `tasks` | your server's public IPv4 | 300 |
| AAAA | `tasks` | your server's IPv6 (only if it has one) | 300 |

If you use **Cloudflare**, set the record to **DNS only** (grey cloud), at least until the certificate is issued.

Check (from your laptop): `nslookup tasks.pinaca.org` should print the server's IP. It can take a few minutes.

### 1.4 Install Docker

Skip if `docker compose version` already works on the server.

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
# log out and back in, then:
docker compose version
```

Docker's own guide: [docs.docker.com/engine/install](https://docs.docker.com/engine/install/).

### 1.5 Get the code

The repository is private: [github.com/ujjawaljain-pinaca/founder-task-manager](https://github.com/ujjawaljain-pinaca/founder-task-manager).

1. On GitHub, create a read-only token: [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new) → Resource owner `ujjawaljain-pinaca` → Only select repositories → `founder-task-manager` → Repository permissions → Contents: **Read-only** → Generate.
2. On the server:

   ```bash
   cd ~
   git clone https://github.com/ujjawaljain-pinaca/founder-task-manager.git synapse
   cd synapse
   ```

   Username: your GitHub username. Password: the token.

**Check:** `ls` shows `apps`, `packages`, `docker-compose.yml` and `.env.example`.

---

## Part 2: The settings file

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Fill in the values below. Leave the Google, Slack and WhatsApp secrets empty for now: Parts 4 to 7 fill them in.

| Setting | What to put |
| --- | --- |
| `DOMAIN` | `tasks.pinaca.org` |
| `PUBLIC_URL` | `https://tasks.pinaca.org` |
| `OWNER_DB_PASSWORD` | output of `openssl rand -hex 24` |
| `APP_DB_PASSWORD` | output of `openssl rand -hex 24` (a different one) |
| `ENCRYPTION_KEY` | output of `openssl rand -hex 32`. **Save a copy in your password manager. Never change it.** |
| `SESSION_SECRET` | output of `openssl rand -hex 32` |
| `ANTHROPIC_API_KEY` | Claude API key: [platform.claude.com](https://platform.claude.com/settings/keys) → API keys → Create key ([guide](https://platform.claude.com/docs/en/get-api-key)) |
| `AI_MODEL_MAIN`, `AI_MODEL_FAST`, `AI_EFFORT_*` | Leave the defaults (Claude Haiku 5.5, low effort: the cheapest) while testing. For better task quality later, set `AI_MODEL_MAIN=claude-sonnet-5-5` and `AI_EFFORT_MAIN=medium`. |
| `MAIL_FROM_ACCOUNT` | `ujjawal.jain@pinaca.org`: the Gmail that sends invites and password resets once it is connected in Part 4 |

Tip: run `openssl rand -hex 32` in the terminal, copy the output, paste into `nano`. Save with `Ctrl+O`, `Enter`, exit with `Ctrl+X`.

**Check:** `grep -c '=$' .env` counts the values still empty. That is fine at this point (Google, Slack and WhatsApp secrets).

---

## Part 3: Start Synapse and make yourself admin

```bash
docker compose up -d --build
```

The first build takes 5 to 10 minutes. It starts:

| Service | What it does |
| --- | --- |
| `postgres` | The database (all tasks, accounts, encrypted connections) |
| `redis` | The job queue |
| `migrate` | Sets up and updates the database, then exits |
| `web` | The app and its API |
| `worker` | Reads messages, asks Claude for tasks, runs schedules |
| `wa-bridge` | Reads the WhatsApp groups you choose (read-only); idle until someone links WhatsApp |
| `caddy` | HTTPS in front of `web` |

Then create the Pinaca workspace and its people (safe to run again):

```bash
docker compose run --rm migrate node dist/seed.js /seed.json
```

And create the first admin account, Ujjawal:

```bash
docker compose run --rm migrate node dist/admin.js invite ujjawal.jain@pinaca.org --admin
```

It prints a one-time link like `https://tasks.pinaca.org/invite#...`, valid for 3 days. Open it, choose your name and a password (at least 10 characters; a short sentence works well), and you are in.

**Check:**

- `docker compose ps` shows everything `running` (and `migrate` exited with 0).
- `curl https://tasks.pinaca.org/api/health` prints `{"ok":true,"database":"ok","worker":"ok","wa_bridge":"ok"}`.
- Opening https://tasks.pinaca.org shows the Synapse sign-in page with a padlock.

If the padlock is missing or the page does not load, see [RUNBOOK.md → HTTPS](RUNBOOK.md#https-certificate-does-not-work).

---

## Part 4: Google (Gmail and Calendar)

Synapse uses Google only to read and reply to email and to read your calendar. Sign-in is with email and password, not Google.

The Google Cloud project and OAuth client already exist (client ID in `.env.example`). If you are setting up from scratch, follow 4.1; otherwise skip to 4.2.

### 4.1 One-time Google Cloud setup (only if not done yet)

1. Open [console.cloud.google.com](https://console.cloud.google.com) signed in as a pinaca.org admin. Create a project named `Synapse`.
2. Enable these APIs (open each link, press **Enable**):
   - [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com)
   - [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)
   - [Google Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com)
3. [Google Auth Platform → Branding](https://console.cloud.google.com/auth/branding): app name `Synapse`, support email, your logo if you like.
4. [Audience](https://console.cloud.google.com/auth/audience): choose **Internal**. Only pinaca.org accounts can connect, and Google does not need to review the app.
5. [Data Access](https://console.cloud.google.com/auth/scopes): add `gmail.readonly`, `gmail.send`, `calendar.events`, `spreadsheets`, `drive.file`, `openid`, `email`, `profile`.
6. [Clients](https://console.cloud.google.com/auth/clients) → **Create client** → Web application, name `Synapse`.

Google's guide: [Get started with the Google Auth Platform](https://support.google.com/cloud/answer/15544987).

### 4.2 Point the client at your server

1. [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients) → `Synapse`.
2. Under **Authorized redirect URIs**, make sure this is listed exactly: `https://tasks.pinaca.org/api/auth/google/callback`
3. Copy the **Client secret** (or add a new one) and put it in `.env` as `GOOGLE_CLIENT_SECRET`. Check `GOOGLE_CLIENT_ID` matches the client ID shown.
4. Apply: `docker compose up -d`

### 4.3 Connect your Gmail

In Synapse: **Apps → Gmail and Google Calendar → Connect**. Choose ujjawal.jain@pinaca.org and allow everything on the consent screen.

**Check:** send yourself an email like "Can you share the Q3 numbers by Friday?". Within 2 minutes it appears as a task. Once connected, invites and password resets are emailed from this account automatically.

Note: because the app is **Internal**, only pinaca.org Google accounts can connect. Personal Gmail addresses are refused by Google.

---

## Part 5: Slack

Each person installs Synapse for themselves and only sees their own DMs, group DMs, and channel messages that mention them. Replies are posted as that person, in the same channel and thread.

### 5.1 Create the Slack app (once, by a Slack admin)

1. Open [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From a manifest** → choose the Pinaca workspace.
2. Paste the whole content of [`deploy/slack-app-manifest.yml`](../deploy/slack-app-manifest.yml) (switch the editor to YAML) → **Next** → **Create**.
3. In **Basic Information** copy **Client Secret** → `.env` `SLACK_CLIENT_SECRET`, and **Signing Secret** → `.env` `SLACK_SIGNING_SECRET`. Check **Client ID** matches `SLACK_CLIENT_ID` in `.env`.
4. Apply: `docker compose up -d`
5. In **Event Subscriptions**, the Request URL `https://tasks.pinaca.org/api/slack/events` should show **Verified**. If not, click **Retry**.
6. If your Slack workspace requires admin approval for apps ([Slack help](https://slack.com/help/articles/222386767-Manage-app-approval-for-your-workspace)), approve Synapse once so others can install it.

Slack's manifest guide: [api.slack.com/reference/manifests](https://api.slack.com/reference/manifests).

### 5.2 Connect your Slack

In Synapse: **Apps → Slack → Connect** → Allow.

Then, in Slack, add the bot to channels whose mentions should become tasks: in each channel type `/invite @Synapse`.

**Check:** ask someone to DM you "Can you review the pricing page by tomorrow?". It appears as a task within seconds.

---

## Part 6: WhatsApp groups (linked device, read-only)

This reads the WhatsApp groups **you pick** from your own WhatsApp, like WhatsApp Web does. It never sends anything; you reply in WhatsApp yourself. It runs on your server only (no third-party service sees your chats), using the open-source [Baileys](https://github.com/WhiskeySockets/Baileys) library at a pinned version.

1. In Synapse: **Apps → WhatsApp groups (your own number) → Link**. A QR code appears.
2. On your phone: WhatsApp → **Settings → Linked devices → Link a device** → scan the QR. ([WhatsApp help](https://faq.whatsapp.com/1317564962315842))
3. Your groups appear in Synapse within a minute. Tick only the groups to read. Direct (one-to-one) chats stay off unless you switch them on.

To stop: **Unlink** in Synapse, or remove the device from your phone. Either way the server deletes its WhatsApp keys.

About ban risk: this is the same way WhatsApp Web connects and it only reads, so the risk is low, but WhatsApp does not officially support third-party linked devices. Do not use it to send bulk messages from your number (Synapse cannot anyway).

**Check:** post "Rahul please send the invoice by Monday" in a watched group. It appears as a task within a minute, marked "Reply yourself in WhatsApp".

---

## Part 7 (optional): WhatsApp Business bot

A separate business number you can text tasks and questions to ("remind me to call the bank at 4"). Needs a phone number that is **not** already on WhatsApp.

1. Follow Meta's [WhatsApp Cloud API Get Started](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started): create a Meta app with the WhatsApp use case, add and verify the business phone number.
2. Create a **permanent token**: [Meta Business Settings → System users](https://business.facebook.com/settings/system-users) → add a system user (Admin) → **Assign assets**: your app (full control) and WhatsApp account → **Generate token** with `whatsapp_business_messaging` and `whatsapp_business_management`, expiry **Never**. ([Meta's access tokens guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens))
3. In the Meta app: **WhatsApp → Configuration → Webhook**:
   - Callback URL: `https://tasks.pinaca.org/api/whatsapp/webhook`
   - Verify token: any long random text; put the same in `.env` as `WHATSAPP_VERIFY_TOKEN`
   - Subscribe to the **messages** field.
4. Meta app → **App settings → Basic → App secret** → `.env` `WHATSAPP_APP_SECRET`. Then `docker compose up -d`.
5. In Synapse: **Apps → WhatsApp Business bot → Set up**: paste the **Phone number ID** (from WhatsApp → API Setup) and the permanent token. The token is stored encrypted and never shown again.

**Check:** from your personal WhatsApp, text the business number "remind me to call Mom at 7". Synapse answers "Added: • Call Mom".

---

## Part 8: Invite your team

Only an admin can invite. Ujjawal is the first admin.

1. **Apps → Accounts (admin)**: fill in their **Work email** and **Name**, tick **Admin** only for people who should manage accounts, and press **Send invite**.
2. Synapse emails them an invite link from your Gmail (if connected), and also shows the link with a **Copy link** button so you can send it on Slack or WhatsApp yourself.
3. They open the link (valid 3 days, works once), choose a password, and land in **their own private space**. They connect only the tools they want (for example only Slack and Gmail).

Full details on managing accounts (disable, reset password, sign out everywhere, delete, make admin): [ADMIN.md](ADMIN.md).

Privacy, in one line: each person sees only their own messages and tasks; when you assign someone a task, they see that task and nothing else; nobody, including admins, can see another person's tasks or chats.

**While testing:** people stay muted, so Synapse never notifies them. Unmute someone in **Apps → People** when you are ready for them to get alerts.

---

## Part 9: Backups, updates and monitoring

### Backups (do this on day one)

Everything lives in the database, plus the WhatsApp link keys.

```bash
mkdir -p ~/backups
crontab -e
```

Add these lines (daily at 02:30 server time, keeps 14 days):

```cron
30 2 * * * cd ~/synapse && docker compose exec -T postgres pg_dump -U ftm_owner ftm | gzip > ~/backups/synapse-$(date +\%F).sql.gz
45 2 * * * find ~/backups -name 'synapse-*.sql.gz' -mtime +14 -delete
```

Copy `~/backups` off the server regularly (for example to Google Drive or S3). Keep `.env` (and especially `ENCRYPTION_KEY`) in your password manager: a backup cannot be read without it.

Restore: see [RUNBOOK.md → Restore a backup](RUNBOOK.md#restore-a-backup).

### Updates

```bash
cd ~/synapse
git pull
docker compose up -d --build
```

Database changes apply automatically (`migrate` runs before the app starts). Check `curl https://tasks.pinaca.org/api/health` afterwards. Read [CHANGELOG.md](../CHANGELOG.md) before updating.

### Monitoring

- Health: `https://tasks.pinaca.org/api/health`. Point a free uptime monitor at it, such as [UptimeRobot](https://uptimerobot.com) or [Better Stack](https://betterstack.com/uptime), with keyword `"worker":"ok"`.
- Logs: `docker compose logs -f worker` (messages being processed), `docker compose logs -f web`, `docker compose logs -f wa-bridge`.
- Errors shown to people carry a reference like `reference 3f9a12bc`. Find it with `docker compose logs web | grep 3f9a12bc`.

---

## Everyday commands

```bash
docker compose ps                                   # what is running
docker compose logs -f worker                       # watch messages turn into tasks
docker compose restart worker                       # restart one service
docker compose run --rm migrate node dist/admin.js list                      # list accounts
docker compose run --rm migrate node dist/admin.js invite someone@pinaca.org # invite link from the server
docker compose run --rm migrate node dist/admin.js reset someone@pinaca.org  # password reset link (also re-enables the account)
```

Something wrong? [RUNBOOK.md](RUNBOOK.md) lists symptoms and fixes.
