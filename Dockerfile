# One build stage for the whole monorepo, then small runtime images per service.
# Pick one with --target, or (hosts without --target, e.g. Railway) with the build arg SERVICE.
ARG SERVICE=web

FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile && pnpm -r build
RUN pnpm deploy --filter @ftm/worker --prod --legacy /out/worker \
 && pnpm deploy --filter @ftm/db --prod --legacy /out/db \
 && pnpm deploy --filter @ftm/wa-bridge --prod --legacy /out/wa-bridge

FROM node:22-alpine AS worker
WORKDIR /app
COPY --from=build /out/worker .
USER node
CMD ["node", "dist/index.js"]

# Read-only WhatsApp linked-device bridge. Its login keys live in the /data volume.
FROM node:22-alpine AS wa-bridge
WORKDIR /app
COPY --from=build /out/wa-bridge .
RUN apk add --no-cache su-exec && mkdir -p /data && chown node:node /data && chmod 700 /data
ENV WA_BRIDGE_DATA=/data
# Starts as root only to take ownership of the data volume (hosts such as Railway
# mount it owned by root), then runs the bridge as the unprivileged node user.
CMD ["sh", "-c", "chown node:node \"$WA_BRIDGE_DATA\" && chmod 700 \"$WA_BRIDGE_DATA\" && exec su-exec node node dist/index.js"]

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

# Default image: the service named by the SERVICE build arg.
FROM ${SERVICE} AS selected
