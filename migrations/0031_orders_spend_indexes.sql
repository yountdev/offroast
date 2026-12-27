CREATE INDEX orders_user_ordered_on ON orders(user_id, ordered_on DESC, id DESC);
CREATE INDEX bags_user_order ON bags(user_id, order_id);
