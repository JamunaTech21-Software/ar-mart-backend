# syntax=docker/dockerfile:1

# ---- base ----
FROM node:24-alpine AS base
# openssl is needed by the Prisma engines; tini forwards signals for a clean shutdown
RUN apk add --no-cache openssl tini
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app

# ---- deps: all dependencies (postinstall runs `prisma generate`) ----
FROM base AS deps
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci

# ---- build: compile TypeScript (including the generated Prisma Client) to dist/ ----
# Also the image of the one-off `migrate` service: it has the Prisma CLI for
# `prisma migrate deploy` and the compiled seed (see docker/migrate.sh).
FROM deps AS build
COPY . .
RUN npm run build

# ---- runtime: production API image (no Prisma CLI, no dev tools) ----
FROM base AS runtime
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# --ignore-scripts: skip our postinstall (prisma generate); the client is already compiled into dist/
# --omit=optional/peer: @prisma/client lists prisma and typescript as optional peers. npm marks them
#   "devOptional" because they are also dev dependencies, and --omit=dev alone keeps them (~320 MB).
RUN npm ci --omit=dev --omit=optional --omit=peer --ignore-scripts && npm cache clean --force
# Password hashing (@node-rs/argon2) ships its compiled code as optional, platform-specific packages,
# which --omit=optional leaves out. Take them from the deps stage (same base image and platform).
COPY --from=deps /app/node_modules/@node-rs/ ./node_modules/@node-rs/
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/uploads && chown -R node:node /app/uploads
USER node
EXPOSE 4100
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/server.js"]
