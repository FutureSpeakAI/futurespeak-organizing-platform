FROM node:24-bookworm-slim AS app
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core ca-certificates curl \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl --fail --silent --show-error https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update && apt-get install -y --no-install-recommends postgresql-client-17 \
 && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.26.1 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig*.json ./
COPY lib ./lib
COPY artifacts/api-server ./artifacts/api-server
COPY artifacts/futurespeak ./artifacts/futurespeak
COPY scripts ./scripts
COPY docs ./docs
COPY .github ./.github
COPY LICENSE README.md NOTICE.md SECURITY.md CONTRIBUTING.md GOVERNANCE.md CODE_OF_CONDUCT.md Dockerfile compose.yaml .env.example .gitignore .dockerignore ./
RUN pnpm install --frozen-lockfile
RUN node scripts/generate-notices.mjs && node scripts/prepare-release.mjs corresponding-source && tar -C generated-artifacts/corresponding-source -czf /app/corresponding-source.tar.gz .
RUN pnpm run typecheck:libs && PORT=3000 BASE_PATH=/ pnpm --filter @workspace/futurespeak build && pnpm --filter @workspace/api-server build
ENV NODE_ENV=production PORT=3000 BASE_PATH=/ PROJECT_ROOT=/app SOURCE_ARCHIVE=/app/corresponding-source.tar.gz PRIVATE_CONFIG_DIR=/private
RUN mkdir -p /media /backups /private && chown -R node:node /media /backups /private /app
USER node
EXPOSE 3000
CMD ["node","artifacts/api-server/dist/index.mjs"]
