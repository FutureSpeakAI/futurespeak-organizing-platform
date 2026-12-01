CREATE INDEX IF NOT EXISTS content_issue_relationship ON content ((data->>'issueId'),kind,status);
CREATE TABLE IF NOT EXISTS member_drafts (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  draft_key text NOT NULL,
  record_id text REFERENCES content(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN('comment','article')),
  body text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,draft_key)
);
CREATE TABLE IF NOT EXISTS organizer_followups (
  id text PRIMARY KEY,
  event_id text NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  issue_id text REFERENCES content(id) ON DELETE SET NULL,
  created_by text REFERENCES "user"(id) ON DELETE SET NULL,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN('draft','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(event_id,created_by,subject,body)
);
CREATE TABLE IF NOT EXISTS operation_evidence (
  id text PRIMARY KEY,
  operation text NOT NULL CHECK(operation IN('backup','restore','upgrade','export','provider')),
  status text NOT NULL,
  summary text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}',
  observed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_migrations(id) VALUES('011-connected-issues') ON CONFLICT DO NOTHING;
