-- Composite user-bag indexes for History search, flavor filtering, bag updates, and bag deletion.
CREATE INDEX bag_tags_user_bag ON bag_tags(user_id, bag_id);
CREATE INDEX bag_notes_user_bag ON bag_notes(user_id, bag_id, created_at);
