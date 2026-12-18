# Build context: the repo root.
FROM node:22-trixie-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/agent/package.json apps/agent/
COPY apps/backend/package.json apps/backend/
# better-sqlite3 ships ready-built binaries; without --ignore-scripts npm would
# try to compile it anyway.
RUN npm ci --ignore-scripts --omit=dev --workspace @pgroute/backend
COPY apps/backend apps/backend
COPY phase0/seed.sql seed.sql
CMD ["node", "apps/backend/src/index.ts"]
