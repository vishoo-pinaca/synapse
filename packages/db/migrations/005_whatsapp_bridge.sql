-- Read-only WhatsApp link (the founder's own number as a linked device) for group chats.
-- One row per workspace. The bridge service reads `wanted` and writes the rest.
CREATE TABLE wa_bridge (
  workspace_id   uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  wanted         boolean NOT NULL DEFAULT false,      -- the user asked to be linked
  status         text NOT NULL DEFAULT 'off',          -- off | starting | waiting_for_scan | connected | logged_out | error
  qr             text,                                 -- current pairing QR payload, short-lived
  phone          text,                                 -- linked number, digits only
  include_direct boolean NOT NULL DEFAULT false,       -- also read one-to-one chats (off by default)
  error          text,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Groups on the linked number. Only groups marked watched are ever read.
CREATE TABLE wa_groups (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  jid          text NOT NULL,
  subject      text,
  watched      boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, jid)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_bridge', 'wa_groups'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid) WITH CHECK (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid)',
      t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO ftm_app', t);
  END LOOP;
END $$;
