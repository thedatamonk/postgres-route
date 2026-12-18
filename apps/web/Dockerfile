# Build context: the repo root.
FROM node:22-trixie-slim
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY packages/shared packages/shared
COPY apps/agent/package.json apps/agent/
COPY apps/backend/package.json apps/backend/
COPY apps/web/package.json apps/web/
COPY apps/docs/package.json apps/docs/
RUN npm ci --ignore-scripts --workspace @pgroute/web --workspace @pgroute/docs
COPY apps/docs apps/docs
COPY docs/guide docs/guide
RUN npm run build -w @pgroute/docs
COPY apps/web apps/web
WORKDIR /app/apps/web
# The docs are static pages, served next to the app under /docs/.
RUN npx vite build && cp -r ../docs/.vitepress/dist dist/docs
# ponytail: vite's preview server is enough for a tool only this machine uses.
CMD ["node", "/app/node_modules/vite/bin/vite.js", "preview"]
