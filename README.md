# FutureSpeak.AI

> [!IMPORTANT]
> **This is the legacy organizing-platform repository.** The actively developed, independently verified public distribution is the [FutureSpeak Civic Engagement Platform](https://github.com/FutureSpeakAI/futurespeak-civic-engagement-platform). Start new installations with the [current quickstart](https://github.com/FutureSpeakAI/futurespeak-civic-engagement-platform/blob/7f66d098c97402148e1ed2330c9f380419e4c8cc/docs/QUICKSTART.md) and [hosting guide](https://github.com/FutureSpeakAI/futurespeak-civic-engagement-platform/blob/7f66d098c97402148e1ed2330c9f380419e4c8cc/docs/HOSTING-MATRIX.md). The current verified source includes neutral installation identity, guarded first-run configuration, independent storage and explicit release limitations.
>
> Existing operators should review the [upgrade and recovery guidance](https://github.com/FutureSpeakAI/futurespeak-civic-engagement-platform/blob/7f66d098c97402148e1ed2330c9f380419e4c8cc/docs/OPERATIONS.md) and [release status](https://github.com/FutureSpeakAI/futurespeak-civic-engagement-platform/blob/7f66d098c97402148e1ed2330c9f380419e4c8cc/docs/RELEASE-STATUS.md) before migrating. Do not replace an installed database, credentials or private storage with another installation’s files. This repository and its original license/history are retained for reference; the historical instructions below describe the older implementation.

A self-hosted publication, discussion community, and organizing platform. Read, discuss, organize. Each organization runs its own installation and PostgreSQL database; no FutureSpeak.AI account, license server, hosted identity subscription, centralized member database, or mandatory telemetry is required.

Original application code is **AGPL-3.0-only**. Commercial hosting is permitted under the license. Read LICENSE and NOTICE.md. The license does not prohibit any political or ideological group. Infrastructure and optional providers can charge fees.

## Installation

Requires a Linux host, Docker with Compose, a domain and HTTPS reverse proxy for public use. For local testing use `http://localhost:3000`.

1. Clone this repository. Copy `.env.example` to `.env`, which must not be committed.
2. Generate three different high-entropy values for the database password, `BETTER_AUTH_SECRET` (at least 32 characters), and `OWNER_SETUP_SECRET`. For example use a password manager or `openssl rand -base64 48`. Enter them privately in `.env`. URL-encode the database password inside `DATABASE_URL`.
3. Set `APP_URL` to the actual origin, not an intended or unverified domain. Keep `ALLOW_EXTERNAL_DELIVERY=false` and leave optional credentials empty for initial setup.
4. Run `docker compose up --build -d`. The migration service creates authentication and application tables, the web service serves the app, and a separate worker handles durable scheduled jobs. Database and media use persistent named volumes.
5. Open `http://localhost:3000` (or your configured HTTPS origin). Register your own account at `/account/register`; the first registrant is only a member.
6. In `/account/security`, enroll an authenticator, verify a code, and securely save backup codes. Open `/setup` and supply your one-time owner secret. Activation is atomic and can only succeed once. Remove `OWNER_SETUP_SECRET` from the environment after activation and restart services.
7. Configure the organization, timezone, contacts, policies, and branding in owner Settings. Upload approved images with alternative text. Configure optional providers only when needed.

Do not expose PostgreSQL publicly. Place the web service behind an HTTPS reverse proxy forwarding the original host and protocol. Set `SOURCE_URL` to your actual corresponding-source repository and preserve visible license/source access when modifying and operating the software over a network.

No demonstration content is installed automatically. To add clearly labeled neutral examples, run `docker compose run --rm web pnpm --filter @workspace/api-server seed`. The owner can remove these examples in Settings. The rules for four modest achievements are installed by the seed command; owners can also create rules directly.

## Non-container development

Node.js 24, pnpm 10.26.1 and PostgreSQL 17 are recommended. Export environment variables from your secure environment manager; then run:

```sh
pnpm install --frozen-lockfile
pnpm --filter @workspace/api-server migrate
pnpm --filter @workspace/api-server seed
PORT=3001 pnpm --filter @workspace/api-server dev
PORT=3000 BASE_PATH=/ pnpm --filter @workspace/futurespeak dev
```

Use a local reverse proxy to route `/api` to port 3001 and other paths to port 3000. The frontend always uses same-origin `/api` requests. The production container needs only one public HTTP service.

## Verification

Run `pnpm run typecheck` and the API tests against an isolated test installation using `TEST_BASE_URL`. Tests create isolated fixture accounts and records, temporarily grant fixture roles directly in their test database, and clean them up. This is not a public authorization bypass. Never aim destructive fixture tests at production.

The browser gauntlet is a separate script with real account journeys, viewport screenshots and automated accessibility checks. Review the local verification report for what was actually executed. Passing automation is not a WCAG conformance or security certification.

See `docs/OPERATIONS.md`, `docs/INTEGRATIONS.md`, `docs/DATA.md`, `docs/SCREEN-INVENTORY.md`, `docs/VERIFICATION.md`, `docs/ROADMAP.md`, `SECURITY.md`, `CONTRIBUTING.md`, `GOVERNANCE.md`, `CODE_OF_CONDUCT.md`, and `docs/STATUS.md`.

For this release, also read the [connected publication guide](docs/CONNECTED-JOURNEYS.md), [private backup/export and isolated restore procedure](docs/OPERATOR-BUNDLES.md), [release notes](docs/RELEASE-NOTES.md), and [later human-pilot scripts](docs/HUMAN-PILOT.md). Module switches are installation database settings; the private brand file does not override them.
