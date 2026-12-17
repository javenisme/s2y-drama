# AGENTS.md

Repository guidance for coding agents working in `nexu-io/opendesign-tv`.

## Architecture & Verification

- **Runtime**: Node `>= 22.19.0` running TypeScript directly via `--experimental-strip-types`. Keep `shared/`, `server/`, `mcp/`, and `tests/` strictly `erasableSyntaxOnly`-compatible (no TS `enum` or constructor parameter properties).
- **Layers**:
  - `shared/` — pure TS types, model/material presets, and tracking config/sanitization helpers (zero Node-only imports).
  - `server/` — Hono local API server, project store, workflow executor, media/FFmpeg wrapper, providers, and Streamable HTTP MCP (`/mcp`).
  - `mcp/index.ts` — standalone stdio MCP server (`stdout` must remain strictly JSON-RPC only).
  - `web/` — React 19 + Vite + Zustand + `react-router` v7 (HTML5 History routing, lazy pages/modals, split vendor chunks).
  - `desktop/` — Electron shell spawning `server/index.ts` as a local `127.0.0.1` sidecar.
- **Core checks**:
  ```bash
  npm run typecheck
  npm run lint:ui
  npm run build
  npm run test:core
  ```

## Tracert Tracking & Analytics

When adding, modifying, or reviewing any analytics / telemetry event in OpenDesign TV, **always read [`docs/TRACKING.md`](docs/TRACKING.md) first** — it is the single source of truth for event names, properties, privacy boundaries, and verification.

### Entry Points

- Config, UTM & sanitization: [`shared/tracking-config.json`](shared/tracking-config.json), [`shared/tracking-config.ts`](shared/tracking-config.ts)
- Compile-time UI click & exposure registry (SSOT): [`shared/tracking-registry.ts`](shared/tracking-registry.ts) (`UI_CLICK_REGISTRY`, `UI_VIEW_REGISTRY`, auto `ui_tier` & `nav_target`)
- Server & MCP (`@powerformer/lens/plugins/tracert/node`): [`server/tracking.ts`](server/tracking.ts) (`OpenTvTracker`, `extractRequestTrackingContext`, `saveInstallationAttribution`)
- Web & Electron Renderer (`@powerformer/lens/web`): [`web/src/tracking/tracert.ts`](web/src/tracking/tracert.ts) (`trackUiClick`, `trackEvent`, `buildAttributedOutboundUrl`, `trackOutboundClick`; lazily loaded as `vendor-tracking`)
- Attributed outbound CTA component: [`web/src/components/common/AttributedOutboundLink.tsx`](web/src/components/common/AttributedOutboundLink.tsx)
- Regression & E2E tests: [`tests/tracert-tracking.test.ts`](tests/tracert-tracking.test.ts)

### Mandatory Rules for New Events

1. **Never import `@powerformer/lens` or `@powerformer/tracert` directly in pages, components, or route handlers.** Always emit through `web/src/tracking/tracert.ts` (browser/desktop) or `OpenTvTracker` (server/MCP) so consent revocation, `DNT`/`Sec-GPC`, `X-Tracert-*` cross-end session propagation, `product: 'opentv'` stamping, and property sanitization stay enforced.
2. **Choose the single authoritative emitter (no double-counting).**
   - Put UI intent events (`element_clicked`) at shared action choke points (e.g. `web/src/store/useAppStore.ts`) rather than duplicating across individual buttons.
   - Put terminal business facts (`work_created`, `*_finished`, `tool_call_finished`) on the Node server / MCP choke points (`server/index.ts`, `server/mcp/tools.ts`).
   - Do not manually emit `page_view` / `page_engagement` / `page_performance` — they are collected automatically by `pageViews({ mode: 'history' })` and `webPerformance({ softNavigation: true })`.
3. **Zero PII or user content.** Never include prompts, scripts, dialogue, API keys, tokens, emails, local absolute paths, or raw stderr/exception text. Use `classifyTrackingError()` for bounded `error_category` values and rely on `sanitizeTrackingProperties()` as defense-in-depth.
4. **Preserve fail-closed & test isolation.** Unconfigured `spmA`, `OPENTV_TELEMETRY=0`, `DO_NOT_TRACK=1`, corrupt `config.json`, failed `/api/settings` bootstrap, CI, and `node --test` child processes must never send network requests or write `tracking-identity.json` / `localStorage` / `sessionStorage` UTM keys. Never send test traffic to `prod`; test against a local mock collector in `tests/tracert-tracking.test.ts` or run manual checks with `OPENTV_TRACERT_ENV=test`.
5. **Use shared UTM & outbound conversion helpers.** Never hand-build raw `open-design.ai` / `go.open-design.ai` CTA URLs in `web/src` — always use `AttributedOutboundLink` or `buildOpenDesignOutboundUrl` with a whitelisted `OpenTvHookId` so `od_entry_id` joins with `element_clicked.entry_id` and degrades cleanly on opt-out/DNT. Never overwrite an existing `first_touch` `utm_source` in `tracking-identity.json` on ordinary startup.
6. **Register UI events in `shared/tracking-registry.ts` and update docs/tests in the same PR.** Every new `element_clicked` or `element_viewed` `(area, element)` pair MUST be declared in [`shared/tracking-registry.ts`](shared/tracking-registry.ts) with an explicit `tier` (`core` / `navigation` / `utility`) and grouped under bounded `option_value` where appropriate. Whenever you add or change an event, `area`/`element`, `hook_id`, or property, update [`docs/TRACKING.md`](docs/TRACKING.md) and add/update assertions in [`tests/tracert-tracking.test.ts`](tests/tracert-tracking.test.ts).

## Fork edition test builds

`npm run build` and Docker build the hosted edition. `npm run test:core` builds a separate local-edition fixture at `web/dist-test-local` for upstream local-server UI tests and also runs hosted account isolation tests. Never disable hosted authentication in the production build to satisfy local UI fixtures.
