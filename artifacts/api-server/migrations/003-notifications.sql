CREATE TABLE IF NOT EXISTS notifications (
 id text PRIMARY KEY,
 user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
 record_id text NOT NULL REFERENCES content(id) ON DELETE CASCADE,
 type text NOT NULL,
 event_key text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz,
 UNIQUE(user_id,event_key)
);
CREATE INDEX IF NOT EXISTS notifications_member_recent ON notifications(user_id,created_at DESC);
INSERT INTO platform_migrations(id) VALUES('003-notifications') ON CONFLICT DO NOTHING;
