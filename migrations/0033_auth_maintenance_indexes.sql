CREATE INDEX auth_challenges_expires ON auth_challenges(expires_at);
CREATE INDEX users_deleting ON users(deleting_at) WHERE deleting_at IS NOT NULL;
CREATE INDEX login_tokens_user ON login_tokens(user_id, created_at);
CREATE INDEX deleted_bags_deleted ON deleted_bags(deleted_at, image_key);
CREATE INDEX security_events_created ON security_events(created_at);
