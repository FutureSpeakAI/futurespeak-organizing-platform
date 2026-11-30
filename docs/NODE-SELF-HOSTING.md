# Standard Node/PostgreSQL installation

The core does not require a Replit, Clerk, hosted Better Auth, or FutureSpeak account. Container configuration is also supplied, but a regular Node process is supported.

1. Install maintained Node.js 24, pnpm 10.26.1, PostgreSQL 16+, and a reverse proxy/TLS certificate for your domain.
2. Create a dedicated PostgreSQL database and least-privilege application role. Use a separate migration role if your operational policy requires it.
3. Set variables described in `.env.example` using your service manager's protected environment file. Never reuse the example placeholders. Generate independent random authentication and one-time setup secrets. Set `APP_URL` to the actual HTTPS origin, `PORT=3000`, `BASE_PATH=/`, and `MEDIA_DIR` to an application-owned persistent directory. Leave optional-provider credentials unset.
4. Run `pnpm install --frozen-lockfile`, `pnpm run typecheck:libs`, `pnpm --filter @workspace/futurespeak build`, `pnpm --filter @workspace/api-server build`, and `pnpm --filter @workspace/api-server migrate`.
5. Run `node scripts/generate-notices.mjs` and `node scripts/package-source.mjs` to prepare the complete corresponding-source download, or configure `SOURCE_URL` to the actual repository containing your deployed revision. Run `NODE_ENV=production pnpm --filter @workspace/api-server start` under a non-root service account. The production process serves both the built website and `/api`; do not expose the development Vite server publicly.
6. Run `pnpm --filter @workspace/api-server worker` as a **separate supervised service**, with the same PostgreSQL and storage configuration. Restart it on failure. Do not enable `WORKER_IN_WEB` when running a separate worker.
7. Proxy the public HTTPS origin to the web port and forward the original protocol/host from the single trusted reverse proxy. Restrict direct access to the application port and PostgreSQL.
8. Register an account, enroll and verify an authenticator, and finish `/setup` using the one-time secret. First registration never confers ownership. Remove the setup secret after activation.
9. Back up PostgreSQL and the persistent media directory consistently. Follow `OPERATIONS.md`; do a disposable restore test before depending on the backups.

For a disposable automated verification, first complete the frozen install, builds, notices and corresponding-source packaging above. With PostgreSQL server/client binaries on `PATH`, run `node scripts/verify-selfhost.mjs`. It creates its **own** socket-only PostgreSQL cluster, random ephemeral signing/setup credentials, synthetic accounts and isolated backups. It never connects to `DATABASE_URL` inherited from your shell or sends external messages. A synthetic signed-webhook fixture tests the real HTTP validation/replay pipeline without contacting Stripe or charging a card. Do not use its isolated trust-authentication settings for a real deployment.

To transfer ownership later, the owner offers it from People to an active account with authenticator enrollment. The recipient must sign in, verify MFA and explicitly accept the 24-hour offer. The prior owner becomes an administrator; a direct self-demotion cannot orphan the installation.
