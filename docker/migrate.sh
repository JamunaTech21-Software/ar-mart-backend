#!/bin/sh
# One-off job run by the `migrate` service before the API starts:
# apply database migrations, then optionally load sample data.
set -e

echo "[migrate] applying database migrations"
npx --no-install prisma migrate deploy

if [ "${SEED_ON_START:-false}" = "true" ]; then
  echo "[migrate] loading sample data"
  node dist/db/seed/index.js
  # This job runs as root; hand the uploads to the API's user (node) so admin uploads can
  # write into the same folders later.
  chown -R node:node "${UPLOAD_DIR:-uploads}"
fi

echo "[migrate] done"
