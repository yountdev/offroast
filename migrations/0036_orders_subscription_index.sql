-- Partial composite index for per-subscription recent box queries in ordered_on DESC, id DESC order.
CREATE INDEX orders_user_subscription_ordered ON orders(user_id, subscription_id, ordered_on DESC, id DESC) WHERE subscription_id IS NOT NULL;
