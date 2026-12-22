# OpenDesign TV Official Workflow Templates

This directory stores lightweight, Git-clone-friendly official workflow templates for OpenDesign TV (`templates/workflows/<slug>/`).

## Keeping `git clone` Small

OpenDesign TV is an open-source repository designed for fast cloning without corporate VPN or internal credentials:

- **Ordinary Git files must stay `<= 1 MiB`** (enforced on every PR by `scripts/check-repository-storage.ts`).
- **Large media and multi-canvas project packs** (`.mp4`, `.glb`, `.zip`, reference images) belong in **Git LFS** (`.lfsconfig` sets `fetchexclude = *`, so regular `git clone` only fetches ~130-byte pointers).
- After a template PR merges to `main`:
  1. `publish-template-catalog.yml` packs any full template bundle into a deterministic `.zip`, uploads it to immutable public Cloudflare R2 (`https://releases.open-design.ai/open-tv/templates/objects/<sha256>.zip`), verifies SHA-256 readback, records the lock in `templates/workflow-downloads.json`, and cleans heavy bundle payloads out of `main` via an automated cleanup PR.
  2. `deploy-templates-dev.yml` stages the catalog for review. New templates stay hidden until approved.
- **Local development requires no deployment credentials.** Local clones consume the public Prism CDN (`https://r.open-design.ai`) and public R2 bundles (`https://releases.open-design.ai`), with automatic offline fallback to the lightweight JSON templates in this folder.

## Template Layout

```text
templates/workflows/<slug>/
  template.json        # Required: metadata, i18n, and inline workflow graph (nodes + edges)
  cover.webp           # Optional: small cover image (<= 150 KB recommended)
  bundle/              # Optional (in PR only): full project.json + canvases/ + assets/ for .zip
                       # Automatically uploaded to R2 & cleaned after merge to main
```

## Selecting the Template Source Locally

When starting OpenDesign TV locally (`npm run dev` / `npm start`), control which template catalog source is used via `OPENTV_PRISM_ENV`:

```bash
# 1. Default (public Prism Prod CDN: https://r.open-design.ai + R2 bundles)
#    Works for all external open-source users; automatically falls back to local templates offline.
OPENTV_PRISM_ENV=prod npm run dev

# 2. Preview a catalog by supplying its HTTPS origin.
OPENTV_PRISM_ENV=dev OPENTV_PRISM_DEV_ORIGIN=https://preview.example.invalid npm run dev

# 3. Pure local / offline mode (skip Prism network sync; use templates/workflows/ + built-in only)
OPENTV_PRISM_ENV=off npm run dev
```

Additional optional overrides (also listed in `.env.example`):

- `OPENTV_PRISM_RESOURCE_ID`: override the Prism Resource UUID (defaults to `59e8f943-a7b5-4279-a93e-63230b575004`).
- `OPENTV_TEMPLATE_CACHE_DIR`: override local snapshot and `.zip` bundle cache directory (defaults to `~/.opentv/cache`).

Inspect live sync status or force a refresh while the server is running:

```bash
curl http://127.0.0.1:41730/api/templates/status
curl -X POST http://127.0.0.1:41730/api/templates/refresh
```

## Local Validation

```bash
npm run templates:check
npm run storage:check
```
