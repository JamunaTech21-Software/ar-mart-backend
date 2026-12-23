# AR Mart — Backend API

REST API for the AR Mart storefront and admin panel: **Node.js 24, TypeScript, Express 5, MySQL 8.4, Prisma 7**.
Everything runs in **Docker**, both locally and on the server.

- API: `http://localhost:4100`
- API docs (Swagger): **`http://localhost:4100/api/docs`**
- Health: `http://localhost:4100/api/v1/health`

---

## 1. Run it (frontend developer: this section is all you need)

**You need:** [Docker Desktop](https://www.docker.com/products/docker-desktop/), running. Node.js is **not** needed.

```bash
git clone https://github.com/JamunaTech21-Software/ar-mart-backend.git
cd ar-mart-backend
cp .env.example .env              # local settings; the defaults work as they are
docker compose up -d --build      # first run takes a few minutes
```

Check that it works:

```bash
docker compose ps -a              # db: healthy · migrate: Exited (0) · api: healthy
curl http://localhost:4100/api/v1/health
```

```json
{ "success": true, "data": { "status": "ok", "version": "0.1.0", "database": { "status": "up", "latencyMs": 3 }, ... } }
```

Then open **http://localhost:4100/api/docs** to see every endpoint and try it out.

What happens on `docker compose up`:

| Service   | What it does                                                                                                                                 |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `db`      | MySQL 8.4. Data is kept in the Docker volume `db-data`. Reachable at `127.0.0.1:3310` (user `armart`, password `armart`, database `armart`). |
| `migrate` | One-off job: applies database migrations and loads sample data, then **exits with code 0**. This is normal.                                  |
| `api`     | The API on port 4100. Starts only after `migrate` succeeded. Uploaded images are kept in the Docker volume `uploads`.                        |

### Sample data

On a local machine the `migrate` job loads sample data (`SEED_ON_START=true`), so every page has something to show:
13 categories (Spices › Ground / Whole / Mixed spices, Rice & lentils, Oil & ghee, …), 34 products with weight variants,
images and about 1,000 reviews, 3 hero slides (one scheduled), a running flash sale, store info, footer links,
the announcement bar, home section content and 3 testimonials.

- Spice products use the names, prices, SKUs and stock from the design (e.g. Chili Powder 250g, `AM-SP-001`, ৳180).
  Their photos come from the design PDF; products without a photo in the design have a labelled placeholder image.
- Images are copied to the `uploads` volume as `<folder>/sample/<file>`, e.g. `http://localhost:4100/uploads/products/sample/chili-powder.jpg`.
- Loading is safe to repeat: missing rows are added, existing ones (and your edits) are kept. The flash sale and hero
  schedule are moved relative to today on every run, so there is always a running sale.
- A sample customer for the sign-in and account pages: **Rahima Akter**, phone `01712345678`, email `rahima@example.com`, password `armart-demo-123`.
- Sample orders: track **#AR-10480** with phone `01812345678` (on its way); Rahima has AR-10482, AR-10351, AR-10210 and AR-10102. AR-10475 to AR-10482 are the rows of the admin's order list (PDF 13). Older orders (AR-10301 to AR-10325) give the customer list (PDF 18) every segment: Nusrat VIP, Farzana Repeat, Tanvir New, Sabbir "Returned twice". AR-10400 to AR-10474 are spread over the last 30 days before the seed ran, a few a day and three today, so the dashboard (PDF 12) has numbers. The next order you place is AR-10483.
- Two sample staff accounts for the admin panel: **owner@example.com** (owner) and **manager@example.com** (store manager), both with password `armart-demo-123`.
- Sample data is **never loaded in production**, even if the seed is run there.

### Signing in during development

No SMS or email is sent locally: the messages are written to the API log.

```bash
docker compose logs api | grep "mock SMS"     # the 6-digit sign-in code
docker compose logs api | grep "mock email"   # the password reset link
```

Login uses two HttpOnly cookies (`am_access`, 15 minutes; `am_refresh`, 30 days, sent only to `/api/v1/auth`).
When a request returns **401**, call `POST /api/v1/auth/refresh` once and retry.

The admin panel has its own login with email and password (`POST /api/v1/admin/auth/login`) and its own cookies
(`am_admin_access`, `am_admin_refresh`). After a **401** on an admin request, call `POST /api/v1/admin/auth/refresh` once and retry.
With `ADMIN_SMS_CODE=true` staff also need a code by SMS (`/verify`); switch it on only with a real SMS provider.

### Everyday commands

```bash
git pull && docker compose up -d --build   # get the latest backend and restart it
docker compose logs -f api                 # follow the API log (Ctrl+C to stop following)
docker compose logs migrate                # see what the migration / sample-data job did
docker compose stop                        # stop (all data is kept)
docker compose start                       # start again
docker compose down                        # stop and remove containers (data is kept)
```

### Card payments

Optional: without Stripe keys everything else works and Card is shown as "coming soon". To try it (test mode, no real money):

1. Put `STRIPE_SECRET_KEY` (`sk_test_…`) and `STRIPE_PUBLISHABLE_KEY` (`pk_test_…`) from <https://dashboard.stripe.com/test/apikeys> in `.env`.
2. Install the [Stripe CLI](https://docs.stripe.com/stripe-cli), then keep this running: `stripe listen --events payment_intent.succeeded,payment_intent.payment_failed,payment_intent.canceled,refund.failed --forward-to localhost:4100/api/v1/payments/stripe/webhook`
3. Put the `whsec_…` it prints in `STRIPE_WEBHOOK_SECRET`, then `docker compose up -d`.

Test cards (any future date, any CVC): `4242 4242 4242 4242` works, `4000 0000 0000 9995` is declined, `4000 0025 0000 3155` asks for 3-D Secure.

### Moving an order through its statuses

Until the admin panel exists, a test tool can do it. Set `DEV_ORDER_STATUS=true` in `.env`, run `docker compose up -d`, then:

```bash
curl -X POST http://localhost:4100/api/v1/dev/orders/AR-10482/status \
  -H 'Content-Type: application/json' -d '{"status":"CONFIRMED"}'
```

Statuses: `CONFIRMED`, `PACKED`, `SHIPPED` (optional `courierName`, `trackingCode`), `DELIVERED`, `CANCELLED`, `RETURNED`. The tool has no login, so keep it off on a server other people can reach; the API refuses to start with it in production.

### Reset the database

| I want to…                                                     | Command                                                                           |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Re-run migrations and reload sample data (keeps existing data) | `docker compose run --rm migrate`                                                 |
| **Start with an empty database** (uploaded images kept)        | `docker compose down && docker volume rm ar-mart_db-data && docker compose up -d` |
| **Wipe everything** (database **and** uploaded images)         | `docker compose down -v && docker compose up -d`                                  |

### Calling the API from the frontend

- Allowed browser origins come from `CORS_ORIGINS` in `.env` (default `http://localhost:3000`). If your Next.js app runs elsewhere, add it there (comma-separated) and run `docker compose up -d`. Other origins get **403 FORBIDDEN**.
- **Call the API through the frontend's own domain.** Add a Next.js rewrite from `/api/v1/:path*` to `{API}/api/v1/:path*` and call `/api/v1/...` from the browser. The login cookies are then first-party; Safari and Chrome block cookies from another site. Server components forward the visitor's `Cookie` header to the API.
- Add the frontend's own address (e.g. `https://ar-mart.vercel.app`) to `CORS_ORIGINS`: browsers send it as `Origin` on sign-in requests, and other origins get **403**.
- **Next.js server-side requests** (SSR, route handlers) should send the header `X-Internal-Key: <INTERNAL_API_KEY>` so they skip the per-IP rate limit. Set `INTERNAL_API_KEY` in this `.env` (32+ characters, e.g. `openssl rand -hex 32`) and the same value in the frontend's **server-only** env. Never put it in `NEXT_PUBLIC_*` or browser code.
- Images: add the API host to `images.remotePatterns` in `next.config` (e.g. `http://localhost:4100/uploads/**`).
- Every response has an `X-Request-Id` header. Quote it when reporting a bug.

### Response format

Every response has one of two shapes:

```jsonc
// success (meta only on paginated lists)
{ "success": true, "data": { }, "meta": { "page": 1, "limit": 20, "total": 64, "totalPages": 4 } }

// error
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "Some fields are invalid",
  "details": [ { "location": "body", "path": "phone", "message": "..." } ] } }
```

| HTTP | `error.code`                                        | When                                                              |
| ---- | --------------------------------------------------- | ----------------------------------------------------------------- |
| 400  | `BAD_REQUEST` · `INVALID_JSON` · `VALIDATION_ERROR` | Bad input (`details` lists each field problem)                    |
| 401  | `UNAUTHORIZED`                                      | Not signed in or session expired                                  |
| 403  | `FORBIDDEN`                                         | Not allowed (also: browser origin not in `CORS_ORIGINS`)          |
| 404  | `NOT_FOUND`                                         | Unknown route or record                                           |
| 409  | `CONFLICT`                                          | Already exists                                                    |
| 413  | `PAYLOAD_TOO_LARGE`                                 | Body over 1 MB, or an image over `MAX_UPLOAD_MB` (products: 5 MB) |
| 415  | `UNSUPPORTED_MEDIA_TYPE`                            | Not a JPG, PNG or WebP image                                      |
| 429  | `TOO_MANY_REQUESTS`                                 | Rate limit; see `Retry-After`                                     |
| 500  | `INTERNAL_ERROR`                                    | Unexpected; details only in the server log                        |
| 503  | `SERVICE_UNAVAILABLE`                               | Database not reachable                                            |

Codes are a stable contract: new ones may be added, existing ones are never renamed.

### Troubleshooting

| Problem                                                                           | Fix                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `port is already allocated` (4100 or 3310)                                        | Another app uses the port. Change `API_PORT` or `DB_PORT` in `.env`, then `docker compose up -d`.                                                                                                                                                               |
| `up` says `service "migrate" didn't complete successfully`; `api` stays `Created` | Run `docker compose logs migrate`. If it says `Invalid environment configuration`, fix the listed `.env` values (compare with `.env.example`). Otherwise it is usually fixed by `docker compose up -d --build` after a `git pull`. Then `docker compose up -d`. |
| `api` keeps restarting                                                            | Run `docker compose logs api`. It lists any `.env` problem (`Invalid environment configuration`), as above.                                                                                                                                                     |
| Browser shows CORS error / API returns 403 `Origin … is not allowed`              | Add your frontend URL to `CORS_ORIGINS` in `.env`, then `docker compose up -d`.                                                                                                                                                                                 |
| Changes in `.env` have no effect                                                  | Run `docker compose up -d` (recreates containers with the new values).                                                                                                                                                                                          |
| Want a clean start                                                                | `docker compose down -v && docker compose up -d --build`                                                                                                                                                                                                        |

---

## 2. Backend development

**You need:** Docker Desktop and **Node.js 24** (`.nvmrc`; `nvm use`).

```bash
cp .env.example .env
npm ci                          # also generates the Prisma Client
docker compose up -d db         # only MySQL, on localhost:3310
npm run db:deploy               # apply migrations
npm run seed                    # sample data
npm run dev                     # API with auto-reload on http://localhost:4100
```

`npm run dev` uses `DATABASE_URL` from `.env` (`localhost:3310`). Inside Docker, Compose overrides it to reach the `db` service.

### Scripts

| Script                                                        | What it does                                                                            |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `npm run dev`                                                 | Start the API with auto-reload (tsx)                                                    |
| `npm run build` / `npm start`                                 | Compile to `dist/` / run the compiled API                                               |
| `npm test` / `npm run test:watch`                             | Tests (Vitest + Supertest; no database needed)                                          |
| `npm run typecheck` · `npm run lint` · `npm run format:check` | Checks: all must pass before a story is Done                                            |
| `npm run lint:fix` · `npm run format`                         | Auto-fix lint / formatting                                                              |
| `npm run db:migrate -- --name <change>`                       | After editing `prisma/schema.prisma`: create and apply a migration (development)        |
| `npm run db:deploy`                                           | Apply pending migrations (what the `migrate` job does)                                  |
| `npm run db:status`                                           | Show which migrations are applied                                                       |
| `npm run db:reset`                                            | Drop the database, re-apply all migrations, run the seed (development only, asks first) |
| `npm run seed`                                                | Load sample data (safe to run repeatedly)                                               |
| `npm run db:studio`                                           | Browse the database in Prisma Studio                                                    |
| `npm run db:generate`                                         | Regenerate the Prisma Client (runs automatically on `npm ci` and `build`)               |

### Project structure

```
prisma/
  schema.prisma          database schema (conventions in its header)
  migrations/            generated SQL migrations: commit them, never edit applied ones
src/
  server.ts              starts the HTTP server
  app.ts                 Express app: logging, security, /uploads, /api/docs, /api/v1, errors
  routes.ts              mounts every module router under /api/v1
  config/env.ts          the ONLY place that reads process.env (validated on start)
  lib/                   prisma client, logger, http helpers (errors, responses, validation)
  middleware/            security (CORS, helmet, rate limit), request logger, 404, error handler
  modules/<name>/        one folder per feature: routes, service, schemas, docs, tests
  docs/                  OpenAPI registry and generator; Swagger UI router
  db/seed/               seed runner and steps
  generated/             Prisma Client (generated, git-ignored)
docker/                  migrate.sh (migrate job), mysql-init/ (development shadow database)
```

### Conventions

- **Responses:** use `sendOk` / `sendCreated` / `sendNoContent` (`src/lib/http/response.ts`). For errors, throw an `AppError` or a helper such as `notFound()`; never send error JSON by hand.
- **Validation:** `parseRequest(req, { params, query, body })` with Zod schemas from the module's `*.schemas.ts`.
- **Docs:** every endpoint is documented in its module's `*.docs.ts` (`registry.registerPath`) in the same story, using the same Zod schemas. Import new docs files in `src/docs/openapi.ts`. A test validates the whole spec.
- **Database:** models are PascalCase; tables are snake_case plurals (`@@map`); bilingual text uses `nameBn` / `nameEn`; times are UTC.
- **Seed steps** (`src/db/seed/steps.ts`) must be idempotent (upsert), because the seed runs on every container start.
- **Logging:** use `req.log` inside requests, `logger` elsewhere. Never log secrets.
- **Git:** `.env`, `node_modules/`, `dist/`, `src/generated/` and uploaded files are git-ignored. Never commit secrets.

---

## 3. Environment variables

All variables are in `.env.example` with comments. The API checks them on start and refuses to start with a clear list of problems.
Empty values (`KEY=`) count as not set.

| Variable                                                                   | Required | Default                                        | Notes                                                                                         |
| -------------------------------------------------------------------------- | -------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                 |          | `development`                                  | `development` · `test` · `production`                                                         |
| `PORT`                                                                     |          | `4100`                                         | Port the API listens on (always 4100 inside Docker)                                           |
| `DATABASE_URL`                                                             | **yes**  |                                                | `mysql://user:password@host:port/db`. Docker overrides it to use host `db`.                   |
| `SHADOW_DATABASE_URL`                                                      |          |                                                | Development only, for `npm run db:migrate`. Empty on the server.                              |
| `JWT_ACCESS_SECRET`                                                        | **yes**  |                                                | 32+ characters. The example value is refused in production.                                   |
| `JWT_REFRESH_SECRET`                                                       | **yes**  |                                                | 32+ characters, different from the access secret. The example value is refused in production. |
| `JWT_ACCESS_TTL`                                                           |          | `15m`                                          | Access-token lifetime                                                                         |
| `JWT_REFRESH_TTL`                                                          |          | `30d`                                          | Refresh-token lifetime                                                                        |
| `CORS_ORIGINS`                                                             | **yes**  |                                                | Comma-separated frontend URLs allowed to call the API from a browser                          |
| `PUBLIC_URL`                                                               | **yes**  |                                                | Public base URL of this API; image URLs are built from it                                     |
| `TRUST_PROXY`                                                              |          | `0`                                            | Reverse proxies in front of the API: `0` locally, **`1` on the server**                       |
| `RATE_LIMIT_WINDOW_SECONDS`                                                |          | `60`                                           | Rate-limit window                                                                             |
| `RATE_LIMIT_MAX`                                                           |          | `300`                                          | Requests per window per client IP on `/api/v1`                                                |
| `INTERNAL_API_KEY`                                                         |          |                                                | 32+ characters. Next.js server requests sending it as `X-Internal-Key` skip the rate limit.   |
| `LOG_LEVEL`                                                                |          | `info`                                         | `fatal` · `error` · `warn` · `info` · `debug` · `trace` · `silent`                            |
| `DEV_ORDER_STATUS`                                                         |          | `false`                                        | Test tool to change order statuses; refused in production                                     |
| `API_DOCS`                                                                 |          | `true`                                         | Serve Swagger UI at `/api/docs`                                                               |
| `UPLOAD_DIR`                                                               |          | `uploads`                                      | Where uploaded images are written                                                             |
| `MAX_UPLOAD_MB`                                                            |          | `10`                                           | Maximum size per image                                                                        |
| `STRIPE_SECRET_KEY`                                                        |          |                                                | `sk_test_…`. Card payments need all three Stripe values; without them Card is off             |
| `STRIPE_PUBLISHABLE_KEY`                                                   |          |                                                | `pk_test_…`, sent to the storefront                                                           |
| `STRIPE_WEBHOOK_SECRET`                                                    |          |                                                | `whsec_…`, see [Card payments](#card-payments)                                                |
| `SMS_PROVIDER`                                                             |          | `mock`                                         | `mock` prints OTP codes to the log (development)                                              |
| **Docker Compose only**                                                    |          |                                                |                                                                                               |
| `API_PORT`                                                                 |          | `4100`                                         | Host port for the API                                                                         |
| `DB_PORT`                                                                  |          | `3310`                                         | Host port for MySQL (bound to `127.0.0.1` only)                                               |
| `SEED_ON_START`                                                            |          | `true`                                         | Load sample data when `migrate` runs. **`false` on the server.**                              |
| `MYSQL_DATABASE` · `MYSQL_USER` · `MYSQL_PASSWORD` · `MYSQL_ROOT_PASSWORD` |          | `armart` · `armart` · `armart` · `armart-root` | MySQL container credentials. **Change the passwords on the server.**                          |

---

## 4. On the server (Ubuntu + Docker)

Same `docker compose up -d --build`, with a production `.env`:

- `NODE_ENV=production`
- New secrets for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_API_KEY` and the `MYSQL_*` passwords (`openssl rand -hex 32`)
- `PUBLIC_URL=https://<api-domain>`, `CORS_ORIGINS=https://<shop-domain>` (plus the Vercel preview URL if needed)
- `TRUST_PROXY=1` (behind nginx/Caddy, which terminates HTTPS)
- `SEED_ON_START=false`, `SHADOW_DATABASE_URL=` (empty)
- `API_DOCS` as preferred

MySQL is bound to `127.0.0.1` and never exposed to the network. Full go-live steps come in Phase 10 (HTTPS proxy, backups, monitoring).

### First owner of the admin panel

No admin account exists on a new server. Create the owner once; the command asks for name, email, mobile number and password
(the password is not shown). The owner then adds the other staff in the admin panel.

```bash
docker compose exec api node dist/cli/create-owner.js
```

It refuses when there is already an owner. The sample staff accounts cannot sign in when `NODE_ENV=production`.
