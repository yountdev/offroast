ALTER TABLE login_tokens ADD COLUMN browser_hash TEXT;
ALTER TABLE login_tokens ADD COLUMN code_hash TEXT;
ALTER TABLE login_tokens ADD COLUMN code_expires_at TEXT;
ALTER TABLE login_tokens ADD COLUMN code_attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX login_tokens_browser ON login_tokens(browser_hash);
