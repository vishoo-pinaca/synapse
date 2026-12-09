# Managing accounts (admins)

Everyone signs in to Synapse with their **work email and a password**. Nobody can create an account on their own: an admin invites them. Ujjawal is the first admin.

All of this is in the app under **Apps → Accounts (admin)**. Only admins see that section.

## Invite someone

1. **Apps → Accounts (admin)** → fill in **Work email** and **Name**.
2. Tick **Admin** only if they should be able to invite and manage others.
3. Press **Send invite**.

What happens:

- If Ujjawal's Gmail is connected (the account set in `MAIL_FROM_ACCOUNT`), Synapse emails them the invite from it, with the subject "Ujjawal Jain invited you to Synapse".
- Either way, the link is shown with **Copy link**, so you can send it on Slack or WhatsApp yourself.
- The link works **once** and for **3 days**. Inviting the same email again cancels the old link.
- Pending invites are listed under **Invites not used yet**, with **Cancel**.

They open the link, choose a password, and land in their own private space, where they pick which tools to connect (any mix of Gmail, Slack and WhatsApp, or none).

Password rules: at least 10 characters, not a common password, not their email name. A short sentence such as `blue tea at four 42` is ideal.

## What each person can see

| Who | Sees |
| --- | --- |
| Each person | Their own connected inboxes, chats and tasks, in their own private space |
| Someone you assign a task to | That task only, under "Given to you by others", where they can update its status. Nothing else of yours. |
| You, as the one who assigned it | Every task you assigned, and its status |
| Admins | The list of accounts (name, email, admin, active, last sign-in). **Not** anyone's tasks, messages or connections. |
| Other founders | Nothing of yours. Each founder's personal tasks and chats stay in their own space. |

This is enforced by the database itself (row-level security), not just the screens, and covered by automated tests on every change.

## Account actions

Each account in the list has these buttons:

| Button | What it does |
| --- | --- |
| **Reset password** | Makes a one-time link (valid 24 hours) to set a new password, emails it to them, and shows it for you to copy. Their old password keeps working until they use the link. |
| **Sign out everywhere** | Ends all their sessions on every device at once (for a lost phone, say). They can sign in again with their password. |
| **Disable** | Signs them out at once and blocks sign-in. Their data stays. Use this when someone leaves, or while you decide. |
| **Enable** | Undoes Disable. |
| **Make admin** / **Remove admin** | Gives or removes admin rights. Takes effect immediately (they sign in again). |
| **Delete** | Permanently removes the account **and everything in their private space**: tasks, stored messages, connected accounts, WhatsApp link. You must type their email to confirm. This cannot be undone (except from a backup). |

Guard rails: you cannot disable, delete or remove admin from your own account, and Synapse always keeps at least one active admin.

Every admin action is recorded (who, what, on whom, when) in the `admin_audit` table.

## People forgot their password

On the sign-in page they press **Forgot your password?** and enter their email. If the account exists and is active, Synapse emails a reset link (valid 30 minutes, works once). The page shows the same answer whether or not the email exists, so nobody can probe for accounts.

If email is not set up yet, use **Reset password** in the admin section and send them the link yourself.

Limits that protect accounts:

- Sign-in: after 8 wrong passwords for one email (or 30 from one network) within 15 minutes, further attempts are refused until the 15-minute window has passed.
- Forgot password: at most 3 emails per address per hour.
- Setting a new password signs that person out everywhere else.

## From the server (when the app is not an option)

If every admin is locked out, or before the first admin exists, run these on the server in the Synapse folder:

```bash
docker compose run --rm migrate node dist/admin.js invite someone@pinaca.org          # invite link
docker compose run --rm migrate node dist/admin.js invite someone@pinaca.org --admin  # invite an admin
docker compose run --rm migrate node dist/admin.js reset someone@pinaca.org           # reset link; also re-enables a disabled account
docker compose run --rm migrate node dist/admin.js list                               # all accounts
```

Each prints a one-time link. Send it to the person privately.

## Muted people (during testing)

**Apps → People** lists the people tasks can be assigned to (they do not need a Synapse account). While **Muted** is on, Synapse never messages or emails them, even when a task is assigned to them. During testing everyone except Ujjawal is muted. Switch it off per person when testing is done.

Synapse also never assigns work by itself: when a message suggests someone else should do something, the task waits in **Review** for you to confirm who it goes to.
