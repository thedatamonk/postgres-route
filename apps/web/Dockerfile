# Build context: the repo root.
FROM node:22-trixie-slim
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY packages/shared packages/shared
COPY apps/agent/package.json apps/agent/
COPY apps/backend/package.json apps/backend/
COPY apps/web/package.json apps/web/
RUN npm ci --ignore-scripts --workspace @pgroute/web
COPY apps/web apps/web
WORKDIR /app/apps/web
RUN npx vite build
# ponytail: vite's preview server is enough for a tool only this machine uses.
CMD ["node", "/app/node_modules/vite/bin/vite.js", "preview"]
