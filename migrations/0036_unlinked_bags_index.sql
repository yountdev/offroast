-- Partial composite index for unlinked bag existence checks and keyset-paginated display order.
CREATE INDEX bags_user_unlinked_sort
  ON bags(user_id, COALESCE(roast_date, substr(created_at, 1, 10)) DESC, id DESC)
  WHERE order_id IS NULL;
