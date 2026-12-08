<!-- Parent: ../AGENTS.md -->
<!-- Generated: 2026-04-29 | Updated: 2026-12-08 -->

# .github/workflows

## Purpose

GitHub Actions CI/CD workflow definitions with strict bidirectional isolation between the Blog (`ci.yml`) and Image Bed (`deploy-image-bed.yml`) pipelines.

## Key Files

| File | Description |
|------|-------------|
| `ci.yml` | Blog, content-tools, visitor-counter, and Go API CI/CD pipeline (`CI and deploy`) |
| `deploy-image-bed.yml` | Image-bed (`image-bed-api`, `image-bed-web`, `shared`, `upload-cli`) verification, GHCR image build, and VPS release (`Deploy Image Bed`) |
| `diagnose-deploy.yml` | Manual SSH connectivity check against the VPS (`workflow_dispatch`) |
| `friend-link-bot.yml` | Issue/cron friend-link review bot; triggers `ci.yml` via `workflow_dispatch` when a commit is pushed |

## For AI Agents

### Bidirectional Isolation & Change Detection
- Both `ci.yml` and `deploy-image-bed.yml` combine GitHub `paths` filters with a fast (~5s, zero-install) `detect` job running `scripts/ci/detect-changes.mjs`.
- When shared root files (`pnpm-lock.yaml`, `package.json`) change, `scripts/ci/detect-changes.mjs` parses the pnpm v9 lockfile and compares exact transitive dependency closures per target domain:
  - Blog-only dependency edits (e.g. adding `fast-check` to `apps/blog`) never trigger `deploy-image-bed.yml` builds, GHCR pushes, or VPS activations.
  - Image-bed-only code, Dockerfile, or dependency edits never trigger `ci.yml` blog builds or VPS deployments.
- Fail-safe behavior: `workflow_dispatch`, missing/zero `before` SHA, shallow-missing base commits, or malformed lockfiles always fall back to running full verification and deployment.

### Blog CI & Deploy (`ci.yml`)
- Triggers: `push` to `main` (blog/content/server/Go-API/shared paths), `pull_request` (same paths), and `workflow_dispatch`.
- Jobs: `detect` → conditional `contract` (API contract & render parity), conditional `api` (Go API test/lint/Docker), conditional `verify-and-build` (filtered `pnpm install`, separate incremental `content-tools-render-v1` cache for `node_modules/.cache/woodfish-content` + exact-match `content-gen-v4` cache without `restore-keys` covering `post-search.json`, `pnpm-lock.yaml`, `apps/blog/package.json`, `public/content/**`, and tracked `public/*-assets/**`, parallel typecheck/tests/builds via `scripts/ci/run-parallel.sh`) → `deploy`.
- Concurrency: build/check jobs cancel stale runs only on `pull_request` (`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`) so `main` deploys are never dropped by a subsequent non-deploying push; `deploy` uses dedicated group `prod-blog-deploy` (`cancel-in-progress: false`).
- `deploy` uses `BLOG_DEPLOY_SSH_KEY` (`blog-deploy` rrsync into `/opt/blog-stack/deploy-incoming/blog`), uploads `release/` and `READY`, and verifies live `REVISION`.

### Image-bed CI & Deploy (`deploy-image-bed.yml`)
- Triggers: `push` to `main` (image-bed/shared/upload-cli/deploy-image-bed non-md paths), `pull_request` (PR verification + Docker dry-run without GHCR push or VPS deploy), and `workflow_dispatch`.
- Jobs: `detect` → `build` (filtered `pnpm install`, parallel `shared`/`image-bed-web`/`image-bed-api`/`upload-cli` checks, BuildKit GHA cache scoped to `muyu-image-bed-api`, GHCR push on `main` only) → `deploy`.
- Concurrency: `build` cancels stale builds only on `pull_request` (`image-bed-build-<ref>`, `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`) so `main` releases are never cancelled by a follow-up `upload-cli`-only push; `deploy` uses dedicated group `prod-image-bed-deploy` (`cancel-in-progress: false`), completely separate from `prod-blog-deploy` and covering both inbox upload and live VPS activation verification end-to-end so consecutive pushes never race on `incoming/web` or `READY`.
- Uses `IMAGE_BED_DEPLOY_SSH_KEY` (`imgbed-deploy` write-only rrsync to `/opt/blog-stack/deploy-incoming/image-bed`). See [host setup](../../deploy/image-bed/README.md#automated-deploy-host-setup).

<!-- MANUAL: -->
