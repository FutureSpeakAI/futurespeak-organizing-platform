CREATE TABLE IF NOT EXISTS mfa_sessions (
  session_id text PRIMARY KEY REFERENCES "session"(id) ON DELETE CASCADE,
  verified_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_migrations(id) VALUES('002-session-proof') ON CONFLICT DO NOTHING;
