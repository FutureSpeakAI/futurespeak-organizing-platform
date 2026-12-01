-- Bind reply activity to the actual reply for current privacy/suppression checks.
DO $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('migration:014-notification-origin'));
  IF NOT EXISTS(SELECT 1 FROM platform_migrations WHERE id='014-notification-origin') THEN
    UPDATE notifications n SET record_id=c.id FROM content c
      WHERE n.type='replies' AND c.kind='comment' AND n.event_key='comment:'||c.id;
    INSERT INTO platform_migrations(id) VALUES('014-notification-origin');
  END IF;
END $$;
