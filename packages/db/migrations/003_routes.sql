-- Global lookup from an outside account (Slack team, Gmail address, WhatsApp
-- number) to the workspace that owns it. Webhooks arrive before we know the
-- workspace, so this table has no row-level security and holds no content.
CREATE TABLE routes (
  provider     provider_kind NOT NULL,
  key          text NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  PRIMARY KEY (provider, key)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON routes TO ftm_app;

-- Lets sign-in find a user's workspaces before any workspace is selected.
CREATE POLICY member_self ON memberships
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
