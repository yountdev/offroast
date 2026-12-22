-- The invite a sign-up email was asked for with, so it can be spent when the link or code is used.
ALTER TABLE login_tokens ADD COLUMN invite_hash TEXT;
