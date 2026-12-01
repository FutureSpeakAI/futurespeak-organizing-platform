# Private exports, backups and isolated restore

These commands are trusted operator actions, not public HTTP endpoints. Backups contain private member information, password hashes, encrypted authentication/provider material and internal records. Protect them with restricted access and encryption at rest; never commit, email, publish or attach a bundle to an issue. Checksums detect corruption, **not malicious replacement**: restore only a trusted backup.

## Prerequisites

Use the release's built API and Node 24, an explicit PostgreSQL connection, persistent media storage, a private persistent `BACKUP_DIR`, and PostgreSQL client tools at least as new as the server. The recommended container includes PostgreSQL 17 clients for the Compose PostgreSQL 17 database. Optional S3 storage uses the configured standard S3 interface.

Retain authentication/encryption secrets and provider configuration separately in your secret manager. Environment secrets are not copied into a bundle; encrypted MFA/OAuth material requires the original encryption secret after restoration. A database backup does not back up your secret manager, DNS, payment processor, social accounts or external delivery history.

## Create and retain

With the documented Compose installation running:

```
docker compose exec web node artifacts/api-server/dist/operations-cli.mjs backup
```

The web container's private `/backups` volume receives a uniquely identified bundle. `export` uses the same complete installation format and records it as an export. The command uses one repeatable-read PostgreSQL snapshot, copies every ready media object's actual bytes, records table counts and SHA-256 checksums, and includes the supported private installation identity file and brand asset files when present. It never labels creation as a successful restore. Pending/unvalidated uploads are not approved media and must be retried after recovery.

Copy completed bundles to encrypted off-host storage using your infrastructure's backup tool. The named volume alone does not protect against loss of the host. Set retention appropriate to your policies and legal duties; deletion from the live application does not instantly erase retained backups. Restrict access and expire them deliberately.

Administration → Operations shows recorded backup/restore observations, current job states and provider evidence. No observation means **unverified**, not healthy. A failed command leaves partial files which must not be used. Verify the manifest and command outcome before retaining a bundle.

## Restore without overwriting an installation

Stop web and worker for the **new isolated target**. Create a separate completely empty database, empty media volume/bucket namespace, and empty private configuration directory. Do not run migrations into that target first: the dump supplies its schema. Never point this procedure at the original installation.

Use the target connection, original encryption secret, explicit target `APP_URL`, target media/private directories and a read-only-mounted trusted backup bundle. Set the explicit confirmation in the target environment, then run:

```
RESTORE_CONFIRMATION='RESTORE INTO EMPTY DATABASE' \
node artifacts/api-server/dist/operations-cli.mjs restore /private-mounted-backup
```

In Compose, use a separate project/environment with the target's private `.env`. **Do not use an ordinary `docker compose run web` here:** it starts the migration dependency and populates the empty target before restoration. Start only the target database, wait for it to be healthy, then explicitly skip dependencies:

```
docker compose up -d db
# Wait for: docker compose exec -T db pg_isready -U futurespeak
docker compose run --rm --no-deps \
  -e RESTORE_CONFIRMATION='RESTORE INTO EMPTY DATABASE' \
  -v /absolute/path/to/trusted-bundle:/restore:ro \
  web node artifacts/api-server/dist/operations-cli.mjs restore /restore
docker compose run --rm --no-deps migrate
docker compose up -d web
```

Use a distinct Compose project name and fresh target volumes; never reuse the source project's database/media/private volumes. Keep the target worker stopped until the inspection below is complete. Do not put connection strings or secrets in command arguments or shell history.

Keep bundle ownership/permissions readable by the image's non-root `node` user without granting public read access. When copying from its source container, `docker compose cp -a` preserves the original numeric ownership. A read-only mount does not override Unix read permissions.

Compose persists supported installation files and brand assets through `PRIVATE_CONFIG_DIR=/private`, mounted in both web and worker. Node installations must similarly select a private persistent directory. A writable container layer is not persistent configuration storage.

The command refuses a populated database or existing private identity files, validates all manifest checksums before restoration, restores ready media without replacing existing objects, verifies restored row counts, revokes login sessions, per-session MFA proof, recovery/verification/challenge records and old backup codes, and quarantines pending mail, social, newsletter dispatch and digest jobs as `needs_review`. TOTP enrollment is retained; generate new backup codes after signing in with your authenticator. Revoked authentication-artifact tables deliberately differ from the snapshot. Social work is not silently declared published. Existing external deliveries may have occurred after the backup snapshot: reconcile them with the provider before any explicit retry.

Run this release's migrations, then start web with workers still stopped. Sign in again with the retained account and authenticator; inspect content, relationships, permissions, media, publication states and commitments. Review quarantined jobs and current recipient consent, verify the target canonical URL, and only then start a worker. Keep test targets' external delivery disabled. The restore observation documents its target counts and media checks; it is not a claim about a later backup.

A snapshot cannot know about withdrawals, account deletion or identity changes made after it was taken. Restore therefore turns off account email preferences, clears newsletter confirmation and event/task contact consent, while retaining participation status and recorded history. Members must grant fresh contact permission; do not treat a historical opt-in as new authorization or send unsolicited mass reconfirmations. Apply any separately retained suppression/deletion history before reopening a recovered installation. Passwords and identities are point-in-time data too; review recovery/security needs before launch.

## Upgrade and recovery

Record the current source revision and container digest. Take and verify an off-host backup before upgrading. Fetch the reviewed release, install frozen dependencies/build (or build its container), stop the old web and worker, apply ordered migrations, start the new web, run health and representative sign-in/read/comment/commitment checks, then resume the worker. Migrations are additive unless a release explicitly says otherwise.

For a failed upgrade, do not guess which schema changes to reverse. Keep the failed target stopped, restore the pre-upgrade trusted bundle into a separate empty environment using the compatible release, quarantine external work, verify it, and switch infrastructure only after an operator approves. A software source checkout does not roll back a database.
