# syntax=docker/dockerfile:1

FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    SOGA_DB_PATH=/data/soga-monitor.db \
    SOGA_TRACKER_LIST=/data/public-domains.txt \
    SOGA_TRACKER_SEED=/app/trackers/public-domains.txt
RUN addgroup -S app && adduser -S app -G app && mkdir -p /data /app/trackers && chown app:app /data /app/trackers
COPY --from=builder --chown=app:app /app/public ./public
COPY --from=builder --chown=app:app /app/data/public-domains.txt ./trackers/public-domains.txt
COPY --from=builder --chown=app:app /app/.next/standalone ./
COPY --from=builder --chown=app:app /app/.next/static ./.next/static
VOLUME ["/data"]
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health?live=1').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
