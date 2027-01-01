-- Covering index for per-user weight preset queries (GROUP BY amount_g with MAX(id)).
CREATE INDEX bags_user_amount ON bags(user_id, amount_g, id);
