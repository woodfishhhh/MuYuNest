# AGENTS.md — apps/image-bed-api

REST API for the personal image CDN (muyu image bed). Built with **Hono** on Node.js, **SQLite** via better-sqlite3, and deployed with Docker.

## Commands

```bash
# From apps/image-bed-api/ or via root npm run image-bed:api:*
npm run dev                    # tsx watch src/server.ts (hot reload)
npm run build                  # tsc → dist/
npm run typecheck              # tsc --noEmit
vitest run                     # unit tests
vitest watch                   # watch mode

# Admin setup (run once)
npm run bootstrap:admin-token  # generate initial admin JWT token
npm run create-admin           # create admin user record
```

## Architecture

```
src/
├── server.ts         # Entry: creates Node HTTP server, mounts Hono app
├── app.ts            # Thin Hono assembly: middleware, rate limits, error handler, route mounts
├── http.ts           # Shared Hono middlewares (requireAuth, rateLimit) + JSON/audit helpers
├── repo.ts           # Pre-compiled better-sqlite3 Statement cache + transactional image/audit queries
├── auth.ts           # Bearer token verification (precompiled lookup + throttled last_used_at)
├── db.ts             # better-sqlite3 init (WAL/mmap/NORMAL/busy_timeout) + SQL migrations
├── env.ts            # zod-validated environment variables
├── rate-limit.ts     # Bounded in-memory rate limiter
├── storage.ts        # Single-decode sharp().clone() WebP+thumb pipeline, KeyedAsyncLock, resolveUnderRoot
├── routes/
│   ├── auth-routes.ts    # /api/health, /api/me, /api/register
│   ├── images-routes.ts  # /api/gallery, /api/upload/precheck, /api/upload, /api/images*
│   └── admin-routes.ts   # /api/tokens*, /api/invites*, /api/users*, /api/audit-logs
├── bootstrap-admin-token.ts  # CLI: print admin token for first-time setup
└── create-admin.ts           # CLI: insert admin user into DB
```

## API Routes

All management routes require a valid Bearer token (`requireAuth`), except `/api/health`, `/api/register`, and the strictly isolated read-only `/api/gallery`.

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Health check (no auth) |
| GET | `/api/gallery` | Read-only curated public gallery (safe projection only, no auth) |
| POST | `/api/upload/precheck` | SHA-256 instant-dedup precheck (requires `upload`) |
| POST | `/api/upload` | Upload image (multipart/form-data, requires `upload`) |
| GET | `/api/images` | List images with composite `(created_at, id)` cursor |
| PATCH | `/api/images/:id` | Update visibility (`isPublic`), tags, alt text, blog ref count |
| DELETE | `/api/images/:id` | Soft delete (or `?hard=true` refcounted purge under hash lock) |
| POST | `/api/images/:id/restore` | Restore soft-deleted image |

## Database

SQLite file at `data/muyu.db` (Docker volume). Schema managed by migration files in `migrations/`. Run migrations on startup automatically.

## Environment Variables

Defined in `src/env.ts` (zod). Copy `deploy/image-bed/image-bed-api.env.example` to configure:

| Variable | Description |
|---|---|
| `PORT` | HTTP port (default 3001) |
| `JWT_SECRET` | Secret for signing admin tokens |
| `STORAGE_DIR` | Absolute path to image storage directory |
| `CORS_ORIGIN` | Allowed CORS origin (blog URL) |

## Docker

```bash
# From repo root
npm run image-bed:deploy:up    # docker compose up -d (prod)
npm run image-bed:deploy:logs  # tail logs
npm run image-bed:deploy:down  # stop
```

Production compose file: `deploy/image-bed/docker-compose.prod.yml`. Images stored in a named volume mounted to `STORAGE_DIR`.

## Testing

Tests in `tests/`. Uses `vitest@^3`. Integration tests mock better-sqlite3 and the file system.
