-- Email and password accounts, invites, password resets, and an admin.
ALTER TABLE users ADD COLUMN password_hash   text;
ALTER TABLE users ADD COLUMN is_admin        boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN disabled_at     timestamptz;
ALTER TABLE users ADD COLUMN session_version integer NOT NULL DEFAULT 1;  -- bump to sign out everywhere
ALTER TABLE users ADD COLUMN last_login_at   timestamptz;

-- One-time links (invites and password resets). Only a SHA-256 of each token is stored.
CREATE TABLE auth_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('invite', 'reset')),
  token_hash  text NOT NULL UNIQUE,
  email       text NOT NULL,
  name        text,
  make_admin  boolean NOT NULL DEFAULT false,
  user_id     uuid REFERENCES users(id) ON DELETE CASCADE,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX auth_tokens_email ON auth_tokens (lower(email));

-- Sign-in and reset attempts, for rate limiting (kept a day).
CREATE TABLE auth_attempts (
  key  text NOT NULL,          -- "ip:1.2.3.4", "email:a@b.c", "forgot:a@b.c"
  ok   boolean NOT NULL,
  at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_attempts_key_at ON auth_attempts (key, at);

-- Audit trail of account changes made by admins.
CREATE TABLE admin_audit (
  id        bigserial PRIMARY KEY,
  actor_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  action    text NOT NULL,
  target    text,
  at        timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON auth_tokens, auth_attempts, admin_audit TO ftm_app;
GRANT USAGE, SELECT ON SEQUENCE admin_audit_id_seq TO ftm_app;
