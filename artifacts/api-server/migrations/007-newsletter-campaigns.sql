CREATE TABLE IF NOT EXISTS newsletter_campaigns(
  id text PRIMARY KEY,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  version integer NOT NULL DEFAULT 1,
  created_by text REFERENCES "user"(id) ON DELETE SET NULL,
  approved_by text REFERENCES "user"(id) ON DELETE SET NULL,
  approved_at timestamptz,
  scheduled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS newsletter_deliveries(
  campaign_id text NOT NULL REFERENCES newsletter_campaigns(id) ON DELETE CASCADE,
  subscriber_id text REFERENCES newsletter(id) ON DELETE SET NULL,
  job_id text NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE,
  UNIQUE(campaign_id,subscriber_id)
);
CREATE INDEX IF NOT EXISTS newsletter_deliveries_campaign_idx ON newsletter_deliveries(campaign_id);
