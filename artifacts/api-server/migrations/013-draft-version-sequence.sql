-- Never reuse a draft version after discard/recreate (including stale tabs).
DO $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('migration:013-draft-version-sequence'));
  IF NOT EXISTS(SELECT 1 FROM platform_migrations WHERE id='013-draft-version-sequence') THEN
    CREATE SEQUENCE IF NOT EXISTS member_draft_versions AS integer NO CYCLE;
    PERFORM setval('member_draft_versions',greatest(coalesce((SELECT max(version) FROM member_drafts),0)+1,1),false);
    ALTER SEQUENCE member_draft_versions OWNED BY member_drafts.version;
    ALTER TABLE member_drafts ALTER COLUMN version SET DEFAULT nextval('member_draft_versions');
    INSERT INTO platform_migrations(id) VALUES('013-draft-version-sequence');
  END IF;
END $$;
