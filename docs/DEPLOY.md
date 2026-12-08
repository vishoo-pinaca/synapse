# Deploying to your server

About 20 minutes the first time. You need: a Linux server you can SSH into, and access to the DNS for pinaca.org.

## 1. Point the address at the server

In your DNS provider, add an **A record**: name `tasks`, value = your server's public IP address. (IPv6 servers: an AAAA record too.) It can take a few minutes to take effect.

Make sure ports **80** and **443** are open to the internet on the server's firewall or cloud security group. Caddy needs them to get the HTTPS certificate.

## 2. Install Docker (skip if `docker compose version` already works)

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # then log out and back in
```

## 3. Get the code

```bash
git clone https://github.com/ujjawaljain-pinaca/founder-task-manager.git
cd founder-task-manager
```

GitHub will ask you to sign in, because the repo is private. Use a personal access token as the password: github.com → Settings → Developer settings → Fine-grained tokens, read-only access to this repo.

## 4. Fill in the settings

```bash
cp .env.example .env
nano .env
```

Fill in every empty value:

| Setting | Where it comes from |
| --- | --- |
| `OWNER_DB_PASSWORD`, `APP_DB_PASSWORD`, `ENCRYPTION_KEY`, `SESSION_SECRET` | Run `openssl rand -hex 32` once for each and paste the output |
| `ANTHROPIC_API_KEY` | console.anthropic.com → API keys |
| `GOOGLE_CLIENT_SECRET` | Google Cloud → Google Auth Platform → Clients → your client |
| `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET` | api.slack.com/apps → your app → Basic Information |

Keep `.env` on the server only. Never commit or share it. `ENCRYPTION_KEY` must never change after first start: stored logins are encrypted with it.

## 5. Start everything

```bash
docker compose up -d --build
docker compose run --rm migrate node dist/seed.js /seed.json
```

The first command builds and starts the app, database, job queue and HTTPS. The second creates the Pinaca workspace and its people (safe to run again).

Check it: `curl https://tasks.pinaca.org/api/health` should print `{"ok":true}`.

## 6. Connect your accounts

1. Open https://tasks.pinaca.org and **Sign in with Google** as ujjawal.jain@pinaca.org. Approve the Gmail, Calendar and Sheets access.
2. Click **Connect Slack** and approve. Then in Slack, invite the app to any channels it should watch: `/invite @Task Manager`.
3. On api.slack.com/apps → your app → **Event Subscriptions**, click **Retry** next to the request URL so Slack verifies it.

New email and Slack messages are checked within 2 minutes and show up on the page as tasks.

## Everyday commands

```bash
docker compose logs -f worker     # watch messages being processed
docker compose ps                 # what is running
git pull && docker compose up -d --build   # update to the latest code
```

## Backups

The database lives in the `pgdata` Docker volume. A nightly dump:

```bash
docker compose exec -T postgres pg_dump -U ftm_owner ftm | gzip > backup-$(date +%F).sql.gz
```

Put that line in a daily cron job and copy the files somewhere off the server.
