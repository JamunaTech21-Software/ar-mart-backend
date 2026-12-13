#!/bin/sh
# One-off job run by the `migrate` service before the API starts:
# apply database migrations, then optionally load sample data.
set -e

echo "[migrate] applying database migrations"
npx --no-install prisma migrate deploy

if [ "${SEED_ON_START:-false}" = "true" ]; then
  echo "[migrate] loading sample data"
  node dist/db/seed/index.js
fi

echo "[migrate] done"
