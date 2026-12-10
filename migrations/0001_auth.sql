CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  method TEXT NOT NULL CHECK (method IN ('passkey', 'email')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE login_tokens (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE auth_challenges (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('register', 'authenticate')),
  challenge TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL
);

CREATE INDEX sessions_expires ON sessions(expires_at);
CREATE INDEX login_tokens_created ON login_tokens(created_at);
