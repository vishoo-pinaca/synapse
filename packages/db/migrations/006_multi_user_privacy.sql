-- Many people in one company, each with a private space.

-- 1) Routes: one outside account can now belong to several private spaces
--    (everyone in the same Slack team, a shared mailbox). WhatsApp Business
--    numbers stay with exactly one space.
ALTER TABLE routes DROP CONSTRAINT routes_pkey;
ALTER TABLE routes ADD PRIMARY KEY (provider, key, workspace_id);
CREATE UNIQUE INDEX routes_whatsapp_one_owner ON routes (key) WHERE provider = 'whatsapp';

-- 2) People you assign work to can see those tasks, and nothing else.
--    The app sets app.user_email (from the verified Google sign-in) only in a
--    separate "assigned to me" context, never together with app.workspace_id.
-- (Only as someone else's teammate: your own "me" row is never matched this way.)
CREATE POLICY assignee_self ON people FOR SELECT
  USING (NOT is_me AND lower(email) = NULLIF(current_setting('app.user_email', true), ''));

CREATE POLICY assignee_read ON tasks FOR SELECT
  USING (area = 'work' AND status NOT IN ('suggested', 'dismissed') AND owner_id IN (
    SELECT id FROM people WHERE NOT is_me AND lower(email) = NULLIF(current_setting('app.user_email', true), '')));

CREATE POLICY assignee_update ON tasks FOR UPDATE
  USING (area = 'work' AND status NOT IN ('suggested', 'dismissed') AND owner_id IN (
    SELECT id FROM people WHERE NOT is_me AND lower(email) = NULLIF(current_setting('app.user_email', true), '')))
  WITH CHECK (area = 'work' AND status NOT IN ('suggested', 'dismissed') AND owner_id IN (
    SELECT id FROM people WHERE NOT is_me AND lower(email) = NULLIF(current_setting('app.user_email', true), '')));

CREATE INDEX people_email ON people (lower(email));
