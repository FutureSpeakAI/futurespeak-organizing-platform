ALTER TABLE media_references ADD COLUMN IF NOT EXISTS is_current boolean NOT NULL DEFAULT true;
