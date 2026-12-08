# One build stage for the whole monorepo, then small runtime images per service.
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile && pnpm -r build
RUN pnpm deploy --filter @ftm/worker --prod --legacy /out/worker \
 && pnpm deploy --filter @ftm/db --prod --legacy /out/db

FROM node:22-alpine AS worker
WORKDIR /app
COPY --from=build /out/worker .
USER node
CMD ["node", "dist/index.js"]

FROM node:22-alpine AS migrate
WORKDIR /app
COPY --from=build /out/db .
USER node
CMD ["node", "dist/migrate.js"]

FROM node:22-alpine AS web
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
CMD ["node", "apps/web/server.js"]
