-- Native apps sign in with a bearer token instead of a cookie. Both live in sessions, told apart by kind.
ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'cookie' CHECK (kind IN ('cookie', 'bearer'));
ALTER TABLE sessions ADD COLUMN label TEXT;

-- APNs device tokens. Signing out removes the session's devices.
CREATE TABLE devices (
  token        TEXT PRIMARY KEY,
  environment  TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
  session_hash TEXT NOT NULL REFERENCES sessions(id_hash) ON DELETE CASCADE,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX devices_session ON devices(session_hash);

-- Rest reminders already pushed, so each one goes out once per bag.
CREATE TABLE notifications_sent (
  bag_id  INTEGER NOT NULL REFERENCES bags(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL CHECK (kind IN ('ready', 'freeze', 'fading')),
  sent_on TEXT NOT NULL,
  PRIMARY KEY (bag_id, kind)
);
