CREATE TABLE IF NOT EXISTS platform_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS installation (id integer PRIMARY KEY CHECK(id=1), data jsonb NOT NULL DEFAULT '{}', owner_activated boolean NOT NULL DEFAULT false);
INSERT INTO installation(id) VALUES(1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS membership (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  roles text[] NOT NULL DEFAULT ARRAY['member'], status text NOT NULL DEFAULT 'active',
  restricted_until timestamptz, reason text, profile jsonb NOT NULL DEFAULT '{}',
  preferences jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS content (
  id text PRIMARY KEY, kind text NOT NULL, title text NOT NULL DEFAULT '', body text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft', category text NOT NULL DEFAULT '', parent text,
  author_id text REFERENCES "user"(id) ON DELETE SET NULL, author_name text NOT NULL DEFAULT 'Demonstration editor',
  data jsonb NOT NULL DEFAULT '{}', version integer NOT NULL DEFAULT 1, demonstration boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS content_kind_status ON content(kind,status,created_at DESC);
CREATE INDEX IF NOT EXISTS content_parent ON content(parent);
CREATE INDEX IF NOT EXISTS content_search ON content USING gin(to_tsvector('english',title||' '||body));
CREATE TABLE IF NOT EXISTS revisions (
  id text PRIMARY KEY, record_id text NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  version integer NOT NULL, snapshot jsonb NOT NULL, actor text, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(record_id,version)
);
CREATE TABLE IF NOT EXISTS interactions (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, record_id text NOT NULL,
  type text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,record_id,type)
);
CREATE TABLE IF NOT EXISTS commitments (
  id text PRIMARY KEY, record_id text NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, kind text NOT NULL,
  status text NOT NULL, consent boolean NOT NULL DEFAULT false, attendance boolean NOT NULL DEFAULT false,
  confirmed_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(record_id,user_id)
);
CREATE TABLE IF NOT EXISTS achievement_events (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  event text NOT NULL, evidence text NOT NULL, actor text,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,event,evidence)
);
CREATE TABLE IF NOT EXISTS achievements (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  rule_id text NOT NULL REFERENCES content(id), event_id text NOT NULL REFERENCES achievement_events(id),
  revoked boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id,rule_id)
);
CREATE TABLE IF NOT EXISTS audit (
  id text PRIMARY KEY, actor text, action text NOT NULL, target text NOT NULL, detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS throttle (key text PRIMARY KEY, count integer NOT NULL, reset_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS jobs (
  id text PRIMARY KEY, type text NOT NULL, record_id text, payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'queued', attempts integer NOT NULL DEFAULT 0,
  run_at timestamptz NOT NULL DEFAULT now(), locked_at timestamptz, last_error text,
  provider_id text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(type,record_id)
);
CREATE TABLE IF NOT EXISTS newsletter (
  id text PRIMARY KEY, email text NOT NULL UNIQUE, consent boolean NOT NULL,
  confirmed boolean NOT NULL DEFAULT false, token_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  unsubscribed_at timestamptz
);
CREATE TABLE IF NOT EXISTS consent_history (
  id text PRIMARY KEY, subject_id text NOT NULL, purpose text NOT NULL, granted boolean NOT NULL,
  policy_version text NOT NULL DEFAULT '1', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS payments (
  id text PRIMARY KEY, user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  checkout_id text UNIQUE, customer_id text, subscription_id text, amount integer NOT NULL,
  currency text NOT NULL DEFAULT 'usd', status text NOT NULL, receipt_url text,
  recurring boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS payment_events (
  id text PRIMARY KEY, type text NOT NULL, processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ad_metrics (
  record_id text NOT NULL REFERENCES content(id) ON DELETE CASCADE, day date NOT NULL DEFAULT current_date,
  impressions integer NOT NULL DEFAULT 0, clicks integer NOT NULL DEFAULT 0, PRIMARY KEY(record_id,day)
);
CREATE TABLE IF NOT EXISTS media (
  id text PRIMARY KEY, owner_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  storage_key text NOT NULL, content_type text NOT NULL, size integer NOT NULL,
  alt text NOT NULL, status text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_migrations(id) VALUES('001-platform') ON CONFLICT DO NOTHING;
