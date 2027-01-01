FROM node:22-bookworm-slim

# build-инструменты нужны, только если не найдётся prebuild better-sqlite3
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY . .

ENV NODE_ENV=production \
    PORT=7860 \
    HOST=0.0.0.0 \
    DB_PATH=/app/data/citytaxi.db

RUN mkdir -p /app/data /app/backups && chmod -R 777 /app/data /app/backups

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD curl -fsS http://127.0.0.1:7860/health || exit 1

CMD ["node", "server/src/index.js"]
