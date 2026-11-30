ALTER TABLE newsletter ADD COLUMN IF NOT EXISTS confirmation_requested_at timestamptz;
ALTER TABLE newsletter ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
CREATE TABLE IF NOT EXISTS newsletter_unsubscribe_tokens(
  token_hash text PRIMARY KEY,
  subscriber_id text NOT NULL REFERENCES newsletter(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
