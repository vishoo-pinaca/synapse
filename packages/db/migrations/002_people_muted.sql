-- A muted person can be assigned tasks but never receives any message or email.
-- Used for teammates added by name during testing.
ALTER TABLE people ADD COLUMN muted boolean NOT NULL DEFAULT false;
