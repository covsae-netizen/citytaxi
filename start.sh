#!/usr/bin/env bash
# Запуск на Replit: ставим зависимости (если нужно) и стартуем сервер на $PORT.
set -e

cd "$(dirname "$0")"

if [ ! -d node_modules ]; then
  echo "==> npm ci"
  npm ci --omit=dev --no-audit --no-fund
fi

mkdir -p data backups

echo "==> CityTaxi на порту ${PORT:-8080}"
exec node server/src/index.js
