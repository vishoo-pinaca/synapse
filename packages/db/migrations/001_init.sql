-- Founder Task Manager: initial schema.
-- Every tenant-owned table carries workspace_id and is protected by row-level
-- security, so one workspace can never read another's data even if app code
-- forgets a WHERE clause. The app connects as the non-owner role "ftm_app" and
-- sets `app.workspace_id` per transaction (see src/index.ts withWorkspace()).

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TYPE task_status   AS ENUM ('suggested', 'todo', 'in_progress', 'waiting', 'done', 'dismissed');
CREATE TYPE task_priority AS ENUM ('urgent', 'high', 'medium', 'low');
CREATE TYPE source_kind   AS ENUM ('gmail', 'slack', 'whatsapp', 'capture', 'manual');
CREATE TYPE provider_kind AS ENUM ('google', 'slack', 'whatsapp');
CREATE TYPE notify_channel AS ENUM ('slack', 'whatsapp', 'email', 'none');
CREATE TYPE raw_status    AS ENUM ('pending', 'filtered', 'processed', 'error');

-- Global (not tenant-owned) -------------------------------------------------

CREATE TABLE workspaces (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  timezone     text NOT NULL DEFAULT 'Asia/Kolkata',
  digest_hour  smallint NOT NULL DEFAULT 8 CHECK (digest_hour BETWEEN 0 AND 23),
  auto_assign  boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email        text NOT NULL UNIQUE,
  name         text,
  google_sub   text UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Tenant-owned ---------------------------------------------------------------

CREATE TABLE memberships (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         text NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'admin', 'member')),
  PRIMARY KEY (workspace_id, user_id)
);

-- Team members tasks can be assigned to. They do not need an app login.
CREATE TABLE people (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name              text NOT NULL,
  email             text,
  slack_user_id     text,
  whatsapp_number   text,
  preferred_channel notify_channel NOT NULL DEFAULT 'slack',
  is_me             boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX people_ws ON people (workspace_id);

-- OAuth tokens and API credentials, encrypted by the app (AES-256-GCM) before insert.
CREATE TABLE connections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider        provider_kind NOT NULL,
  account_ref     text NOT NULL,              -- e.g. email address, Slack team id, WA phone id
  credentials_enc bytea NOT NULL,
  config          jsonb NOT NULL DEFAULT '{}', -- e.g. sheet id, gmail history id
  status          text NOT NULL DEFAULT 'active',
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, provider, account_ref)
);

-- Every inbound message, kept briefly for audit and reprocessing.
CREATE TABLE raw_messages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source        source_kind NOT NULL,
  external_id   text NOT NULL,
  thread_ref    text,
  sender        text,
  sender_name   text,
  subject       text,
  body          text NOT NULL,
  permalink     text,
  received_at   timestamptz NOT NULL,
  status        raw_status NOT NULL DEFAULT 'pending',
  filter_reason text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, source, external_id)
);
CREATE INDEX raw_messages_pending ON raw_messages (workspace_id, status) WHERE status = 'pending';

CREATE TABLE tasks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title            text NOT NULL,
  details          text,
  owner_id         uuid REFERENCES people(id) ON DELETE SET NULL,
  waiting_on_id    uuid REFERENCES people(id) ON DELETE SET NULL,
  source           source_kind NOT NULL,
  source_link      text,
  due_at           timestamptz,
  priority         task_priority NOT NULL DEFAULT 'medium',
  status           task_status NOT NULL DEFAULT 'todo',
  tags             text[] NOT NULL DEFAULT '{}',
  confidence       real,
  calendar_event_id text,
  sheet_row_key    text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz
);
CREATE INDEX tasks_ws_status ON tasks (workspace_id, status);
CREATE INDEX tasks_ws_due    ON tasks (workspace_id, due_at);
CREATE INDEX tasks_title_trgm ON tasks USING gin (title gin_trgm_ops);

-- Which messages produced (or duplicated) a task.
CREATE TABLE task_sources (
  task_id        uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  raw_message_id uuid NOT NULL REFERENCES raw_messages(id) ON DELETE CASCADE,
  workspace_id   uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  is_duplicate   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (task_id, raw_message_id)
);

-- History for the weekly review: status changes, due-date slips, time tracking.
CREATE TABLE task_events (
  id           bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  task_id      uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  kind         text NOT NULL,  -- created | status | due_changed | assigned | timer_start | timer_stop
  data         jsonb NOT NULL DEFAULT '{}',
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_events_ws_at ON task_events (workspace_id, at);

-- Row-level security -----------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['memberships','people','connections','raw_messages','tasks','task_sources','task_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid) WITH CHECK (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid)',
      t);
  END LOOP;
END $$;

-- Keep updated_at fresh.
CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
CREATE TRIGGER tasks_touch BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- App role: no table ownership, so RLS always applies to it.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ftm_app') THEN
    CREATE ROLE ftm_app LOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO ftm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ftm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ftm_app;
