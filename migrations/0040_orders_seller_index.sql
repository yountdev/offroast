-- Partial composite index for per-seller orders pagination in ordered_on DESC, id DESC order.
CREATE INDEX orders_user_seller_ordered_on ON orders(user_id, seller_id, ordered_on DESC, id DESC) WHERE seller_id IS NOT NULL;
