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
  CMD wget -S -O /dev/null -T 4 http://127.0.0.1:3000/api/health?live=1 2>&1 | awk '/HTTP\/[0-9.]+ [0-9]{3}/{for(i=1;i<=NF;i++)if($i~/^HTTP\//)c=$(i+1)+0}END{exit !(c>=200&&c<500)}'
CMD ["node", "server.js"]
