# Operations, backup, restore, and upgrades

## Runtime

The web/API and durable worker are separate Compose services sharing PostgreSQL. Jobs are claimed transactionally with `FOR UPDATE SKIP LOCKED`. An interrupted external publication becomes `needs_review`, not automatically retried: a timeout may mean a provider accepted the post. Rate-limited explicit provider rejections can retry; provider IDs are required before recording success.

Persist both the PostgreSQL and media volumes. S3-compatible storage is an alternative to the media volume. Never treat an unmounted container filesystem as permanent storage. Image uploads are limited to PNG, JPEG and WebP, at most 5 MB, with required alternative text and decoded-image validation before public serving.

HTTPS is required for public operation and secure cookies. `APP_URL` controls authentication origins/callbacks and default canonical URLs. The installation's actual canonical origin is editable by the owner; DNS is a separate operator responsibility.

Use an environment secret manager for identity keys, auth secret, SMTP credentials, storage keys, and Stripe credentials. Do not put them in source, logs, social drafts, support tickets, or screenshots. Restrict database access and keep clocks synchronized for TOTP and webhook signatures.

## Backups on independent self-hosted PostgreSQL

These instructions are for the independent Compose installation, not a host-managed database with its own recovery service.

Create regular encrypted PostgreSQL custom-format dumps using your database operator's backup process, for example `pg_dump --format=custom --file=<protected-output> <your-database>`. Store copies off-host with restricted access and retention. Back up the media volume or object bucket separately; a database dump does not include image bytes. Protect the auth secret and integration keys using a separate secret-recovery process.

Restore drills must use a new isolated database and isolated media location. Restore with `pg_restore --no-owner --no-privileges --dbname=<isolated-database> <protected-dump>`, configure the isolated application against that database, disable external delivery and payment credentials, and verify users, published content, shared discussions, commitments and images. Never restore over a live database without a reviewed outage/recovery plan.

Record recovery-point and recovery-time objectives. Check encryption, backup freshness, restore success, and deletion retention. A source-code archive is not a data backup.

On managed hosting, use the provider's documented checkpoint, point-in-time recovery and scheduled-backup facilities. Do not deploy application dump jobs into a provider-managed production database.

## Upgrade

Review release notes and dependency/security changes. Test against a restored isolated copy with external delivery disabled. Take verified data/media backups through the appropriate hosting facility. Pull the new release; build it; run the explicit migration service once; then restart web and worker. The application does not perform production DDL on ordinary web startup.

For rollback, code rollback alone cannot undo a schema/data migration. Review migration compatibility or restore a verified database/media recovery point. Keep old encrypted backups until the upgrade has been accepted.

## Monitoring

Use the API health endpoint and worker/job queue. Request logs omit cookies, authorization headers and query strings; application errors return bounded generic messages. Forward logs to an operator-controlled sink with appropriate retention. Do not add private content, credentials or individual political/participation profiles to metrics. Aggregate ad impressions and clicks are intentionally separate from member identity.

Current limitations and unverified checks must remain visible in the local gauntlet report. No uptime, WCAG or security certification is implied.
