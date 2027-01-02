-- Partial covering indexes for per-user photo storage quota sums.
CREATE INDEX bags_user_image_bytes ON bags(user_id, image_bytes) WHERE image_bytes > 0;
CREATE INDEX deleted_bags_user_image_bytes ON deleted_bags(user_id, image_bytes) WHERE image_bytes > 0;
