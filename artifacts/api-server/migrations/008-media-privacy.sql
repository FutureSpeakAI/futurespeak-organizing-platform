CREATE TABLE IF NOT EXISTS media_references(
  media_id text NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  record_id text NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  PRIMARY KEY(media_id,record_id)
);
CREATE INDEX IF NOT EXISTS media_references_record_idx ON media_references(record_id);
