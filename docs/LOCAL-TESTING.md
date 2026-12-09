# Testing on your own computer first

Everything runs on your laptop in Docker. Your real Gmail and Slack connect to it, using the same Claude key. Nothing is sent to your team: only you are unmuted.

You need **Docker Desktop** (docker.com/products/docker-desktop), installed and running.

## Part A: Gmail (10 minutes)

1. **Allow the local address in Google.** In [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients) → your client, add the Authorized redirect URI `http://localhost:3000/api/auth/google/callback`.

   Save. Keep the tasks.pinaca.org entries too.

2. **Get the code and settings.**

   ```bash
   git clone https://github.com/ujjawaljain-pinaca/founder-task-manager.git
   cd founder-task-manager
   cp .env.example .env
   ```

   In `.env`, set `PUBLIC_URL=http://localhost:3000` and `DOMAIN=localhost`. Then fill in the secrets as in DEPLOY.md step 4. (`openssl rand -hex 32` makes each random value; on Windows use Git Bash.)

3. **Start it.**

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
   docker compose run --rm migrate node dist/seed.js /seed.json
   docker compose run --rm migrate node dist/admin.js invite ujjawal.jain@pinaca.org --admin
   ```

   The last command prints an invite link. Open it, choose a password, and you are signed in.

4. In **Apps**, connect Gmail, then send yourself a test email such as "Can you share the Q3 numbers by Friday?". Within 2 minutes it shows up as a task.

Watch what happens: `docker compose logs -f worker`.

## Part B: Slack (adds 10 minutes)

Slack has to reach your laptop from the internet, so this uses a free Cloudflare tunnel (no account needed).

1. Install `cloudflared` (macOS: `brew install cloudflared`; Windows/Linux: developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads).
2. Run `cloudflared tunnel --url http://localhost:3000`. It prints an address like `https://random-words.trycloudflare.com`. Keep that window open.
3. In `.env`, set `PUBLIC_URL` to that address, then `docker compose -f docker-compose.yml -f docker-compose.local.yml up -d` to apply it.
4. Add that address in two places:
   - Google client: redirect URI `https://random-words.trycloudflare.com/api/auth/google/callback`
   - Slack app (api.slack.com/apps → your app): **OAuth & Permissions** → Redirect URLs → `https://random-words.trycloudflare.com/api/auth/slack/callback`; **Event Subscriptions** → Request URL → `https://random-words.trycloudflare.com/api/slack/events` (it should show Verified)
5. Open the tunnel address (not localhost), sign in, and in **Apps** click **Slack → Connect**, then send yourself a Slack DM like "remind me to review the pricing page tomorrow".

The tunnel address changes each time you restart `cloudflared`, so steps 3 and 4 repeat each session. On the real server none of this is needed.

## When you're done

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml down      # stop (keeps data)
docker compose -f docker-compose.yml -f docker-compose.local.yml down -v   # stop and erase test data
```
