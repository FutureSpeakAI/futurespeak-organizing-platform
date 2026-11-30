ALTER TABLE payments ADD COLUMN IF NOT EXISTS latest_invoice_at timestamptz;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS latest_invoice_id text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS subscription_status text;
CREATE TABLE IF NOT EXISTS payment_transactions (
  id text PRIMARY KEY,
  payment_id text NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  processor_id text NOT NULL,
  kind text NOT NULL,
  amount integer NOT NULL CHECK(amount>=0),
  currency text NOT NULL DEFAULT 'usd',
  status text NOT NULL,
  payment_intent_id text,
  refunded_amount integer NOT NULL DEFAULT 0,
  refund_id text,
  refund_status text,
  receipt_url text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_transactions_payment ON payment_transactions(payment_id,created_at DESC);
CREATE INDEX IF NOT EXISTS payment_transactions_intent ON payment_transactions(payment_intent_id);
