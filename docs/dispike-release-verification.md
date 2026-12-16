# Dispike Drama release verification — 2026-12-16

- Upstream base: `806b1def0537406d71cda0b0f4008f4851040956` (Apache-2.0; original notices retained).
- Core regressions: 92 passed, zero failures/skips. Follow-up event/API regressions after tenant event isolation: 7 passed.
- Hosted integration: 13 passed on Node 22, including account/session isolation, colliding project IDs over actual SSE, CSRF, single-use confirmations, quote refusal, and mocked media requests/receipt ownership.
- Hosted browser: 1 end-to-end scenario passed: sign-in gate, account connection, project/canvas, cancelled/accepted director confirmation, native node quote cancellation, billing and mobile layout. Model responses were mocked.
- TypeScript, production web build, UI lint (zero errors/warnings), production dependency audit (zero vulnerabilities), and diff whitespace checks passed.
- Live read-only preflight verified the existing account, model list and image/video quotes. No paid generation was submitted. Prices and wallet settlement remain controlled by Dispike TokenHub; no Stripe changes.
- Docker image is built by Railway; local Docker daemon was unavailable. Production deployment and actual paid output are separate verification steps.
- Hosted mode excludes CLI agents, local filesystem integrations, arbitrary provider configuration, upstream purchase flows and desktop/plugin installers. Unsupported features are explicit.
- Proprietary Prism/Vela runtime packages removed. Full historical standalone mode remains a compatibility target, not a publicly exposed cloud interface.

Detailed local logs and screenshots are retained in the task workspace; no credentials are included.

## Container packaging correction

The first Railway image built successfully but failed on startup because the static imports of scripts/local-h3/weights.mjs and fl2va.json were missing. Dockerfile now includes both files. A fresh runtime-only directory with production dependencies (npm ci --omit=dev --ignore-scripts) successfully imports the hosted server on Node 22 and returns health HTTP 200. No model request was made.
