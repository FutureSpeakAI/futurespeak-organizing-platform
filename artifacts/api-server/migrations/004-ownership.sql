CREATE TABLE IF NOT EXISTS ownership_offers (
 id text PRIMARY KEY,
 from_user text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
 to_user text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'pending',
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours'
);
CREATE INDEX IF NOT EXISTS ownership_offers_recipient ON ownership_offers(to_user,status);
INSERT INTO platform_migrations(id) VALUES('004-ownership') ON CONFLICT DO NOTHING;
