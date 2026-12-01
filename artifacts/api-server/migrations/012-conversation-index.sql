CREATE INDEX IF NOT EXISTS content_issue_discussion_idx ON content((data->>'discussionId')) WHERE kind='issue';
INSERT INTO platform_migrations(id) VALUES('012-conversation-index') ON CONFLICT DO NOTHING;
