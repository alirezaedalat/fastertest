# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.1] - 2026-12-09

### Fixed

- CI: install k6 from GitHub Releases with SHA256 verify (apt `dl.k6.io` GPG broken on ubuntu-latest)
- CI: bump `actions/checkout` and `actions/setup-node` to v5 (Node 24 runtime; clears Node 20 deprecation)

## [1.2.0] - 2026-12-09

### Added

- Large UI modularization: `ftAdmin` / `ftHistory` / `ftCharts` / `ftChartInstances` (~2.4k lines out of `app.js`)
- Scenario generators + registry modules; TestManager further slimmed (~1.7k lines)
- Sample **gRPC health** and **k6 browser** scenarios; npm `test:grpc` / `test:browser` wired
- Single control-plane **instance lock** (`data/control-plane.lock`; override with `ALLOW_MULTI_INSTANCE=1`)

### Changed

- Docs/assessment updated for modular UI and protocol samples

## [1.1.1] - 2026-12-09

### Added

- SSRF checks on run `BASE_URL` / URL-like `customEnv` and http(s)/ws(s) literals in scenario files
- File-backed worker job queue (`data/worker-jobs.json`) and pause/resume session persistence
- Sample scenarios: HTTP headers + WebSocket echo; history/builtins extracted from TestManager
- NDJSON metrics module (`server/metrics/ndjsonMetrics.js`); chart bootstrap helper
- Admin **Workers** tab (heartbeat / health / capacity)
- Refreshed framework assessment for 1.1.x

### Changed

- Target policy allows `ws:` / `wss:` schemes for WebSocket scenarios
- Admin UI: empty modes shown as denied (fail-closed), not “full access”

## [1.1.0] - 2026-12-09

### Added

- One-time WebSocket tickets (`POST /api/auth/ws-ticket`) instead of JWT in the upgrade URL
- SSRF / target URL policy for cURL import (`TARGET_ALLOWLIST`, `TARGET_DENYLIST`, private IP block)
- Minimal k6 spawn environment + customEnv allowlist module + secret redaction in live output
- Split API rate limits (API / auth / ticket) with standard rate-limit headers
- Fail-closed RBAC: empty `modes` deny; empty `teams` only see unteamed scenarios
- Distributed workers v1: registry, job queue, `DistributedExecutor`, `npm run worker`, Compose
  `workers` profile — see `docs/DISTRIBUTED.md`
- Admin endpoint `GET /api/admin/workers`
- Sample scenarios: `sample-http-post`, `sample-http-chain`
- CI k6 smoke job; route modules (`authRoutes` / `adminRoutes` / `testRoutes`); `LocalK6Executor`
- UI helper `public/modules/wsClient.js` for ticket-based reconnect

### Changed

- `getClientIp` honors `X-Forwarded-For` only when `TRUST_PROXY` is set
- Default non-admin permissions: teams `api`, modes `scenario` + `curl`
- cURL / chain imports default to team `api`
- Compose MySQL publishes on `127.0.0.1` by default
- Docs: API WebSocket, README ACL/distributed limits, framework assessment CI note

### Security

- WebSocket Origin check, maxPayload, heartbeat/idle, per-user connection cap
- Startup warning for non-privileged users with empty modes

## [1.0.0] - 2026-08-05

### Added (historical — moved from Unreleased)

- Full k6 AGPL-3.0 text and FasterTest ISC under `licenses/`; Docker license paths and OCI labels
- Compliance docs, third-party notices, pinned k6 **v1.8.0** in Docker, Compose hardening
- MySQL storage, Docker Compose, GitHub Actions CI, FasterTest branding

### Notes

- Store APIs are async; JSON files remain available when MySQL is not configured

### Added

- Initial open-source release: k6 UI, JWT/RBAC, invites, audit log, cURL import, VM deploy scripts
