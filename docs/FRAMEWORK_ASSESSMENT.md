# Framework assessment (honest)

This is an internal B2B **load-test platform**: a Vue UI + Express API that runs **k6 on the host
VM** (or optional remote workers), plus a k6 script library and shared utilities. It is **not** a
full multi-region SaaS grid like Grafana Cloud k6 or BlazeMeter.

For setup see [README.md](../README.md). For workers see [DISTRIBUTED.md](./DISTRIBUTED.md).

---

## What works well

| Area               | Reality                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| **UI + API**       | JWT auth, RBAC, invites, password reset, admin audit, live WebSocket metrics (ticket handshake)  |
| **Test control**   | Start/stop/pause/resume, history, report retention, cURL import                                  |
| **k6 integration** | Local spawn + optional distributed workers; sample HTTP + WebSocket scenarios                    |
| **Security**       | WS tickets, SSRF on targets/`BASE_URL`/scenario literals, fail-closed modes/teams, spawn allowlist |
| **Ops**            | systemd/nginx examples, health endpoint, Compose (MySQL + workers), GitHub Actions CI            |
| **Quality**        | `npm test` (~186+), lint, Prettier, k6 smoke in CI                                               |

---

## Gaps (known)

| Gap                     | Notes                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------- |
| **Protocol scenarios**  | WebSocket sample shipped; gRPC/browser still via custom scripts / cURL import      |
| **Control-plane HA**    | One API process; job queue is file-backed but not a multi-primary cluster          |
| **Frontend size**       | `app.js` still large; production uses Vite bundle (`npm run build:ui`)             |
| **Observability stack** | InfluxDB/Grafana helpers exist; not a full bundled APM stack                       |

---

## Ratings (subjective, for planning)

| Dimension                           | Score   | Comment                                      |
| ----------------------------------- | ------- | -------------------------------------------- |
| Internal team tooling               | **5/5** | Strong self-hosted control plane             |
| Scenario breadth                    | **4/5** | Multiple HTTP samples + WS echo + cURL import |
| Protocol coverage (WS/gRPC/browser) | **3/5** | WS sample; gRPC/browser still DIY            |
| Production deploy story             | **5/5** | VM + Docker + workers docs                   |
| Test automation (Node + k6)         | **5/5** | Broad suite + CI k6 smoke                    |
| “Matches Amazon/Microsoft”          | **N/A** | Not a meaningful comparison for this repo    |

---

## Recommended next steps

1. Add org-specific k6 scenarios (or import via UI cURL).
2. Keep [README.md](../README.md) scenario table updated when scripts change.
3. For multi-VM load, run `EXECUTION_MODE=auto` with worker agents ([DISTRIBUTED.md](./DISTRIBUTED.md)).
4. Optionally add Influx/Grafana Compose if the team wants long-term metric retention.

---

## References

- [k6 documentation](https://k6.io/docs/)
- [docs/DISTRIBUTED.md](./DISTRIBUTED.md)
