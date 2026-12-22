-- Accounts. Row 0 is the system (app-wide settings) and row 1 is the owner.
-- The address below is a placeholder. deploy.yml fills in the real one after the build, since the demo ships these files.
CREATE TABLE users (
  id               INTEGER PRIMARY KEY,
  email            TEXT NOT NULL UNIQUE COLLATE NOCASE,
  webauthn_user_id BLOB NOT NULL UNIQUE,
  time_zone        TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  image_bytes      INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL,
  verified_at      TEXT NOT NULL,
  last_seen_at     TEXT,
  deleting_at      TEXT
);
INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (0, 'system', randomblob(32), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
-- The owner's passkeys were registered under this id, so it has to stay.
INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (1, 'owner@example.com', CAST('owner' AS BLOB), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE TABLE invites (
  code_hash  TEXT PRIMARY KEY,
  note       TEXT,
  max_uses   INTEGER NOT NULL DEFAULT 1,
  uses       INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE security_events (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  label      TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX security_events_user ON security_events(user_id, created_at);

CREATE TABLE usage_counters (
  key   TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

ALTER TABLE passkeys ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
UPDATE passkeys SET user_id = 1;
CREATE INDEX passkeys_user ON passkeys(user_id);

ALTER TABLE sessions ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
UPDATE sessions SET user_id = 1;
CREATE INDEX sessions_user ON sessions(user_id);

ALTER TABLE auth_challenges ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE login_tokens ADD COLUMN email TEXT COLLATE NOCASE;
ALTER TABLE login_tokens ADD COLUMN purpose TEXT NOT NULL DEFAULT 'signin' CHECK (purpose IN ('signin', 'signup', 'change_email'));
UPDATE login_tokens SET email = (SELECT email FROM users WHERE id = 1);
CREATE INDEX login_tokens_email ON login_tokens(email, created_at);
