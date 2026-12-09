# Distributed execution

FasterTest can run k6 on remote **worker agents** while the UI server acts as the **control plane**. Local mode remains the default.

## Execution modes

| Mode | Behavior |
|------|----------|
| `local` | k6 runs on the control plane host (default). |
| `distributed` | VUs are sharded across registered workers (`DistributedExecutor` + `JobQueue`). |
| `auto` | Uses distributed when ≥1 healthy worker is registered; otherwise local. |

```env
EXECUTION_MODE=local   # or distributed | auto
WORKER_AUTH_TOKEN=<secret>
```

## Control plane

The server already mounts:

- `POST/GET /api/internal/workers/*` (Bearer `WORKER_AUTH_TOKEN`)
- `GET /api/admin/workers` (admin JWT) — worker list / health

If `WORKER_AUTH_TOKEN` is unset, worker endpoints return **503**.

## Worker agent

On each load-generator host (k6 installed, reachability to targets):

```env
CONTROL_PLANE_URL=http://control-plane:3001
WORKER_TOKEN=<same as WORKER_AUTH_TOKEN>
WORKER_ID=worker-1
WORKER_MAX_VUS=50
```

```bash
npm run worker
```

The agent heartbeats, claims jobs, runs k6 via `LocalK6Executor`, and streams stdout/stderr/exit events back to the plane. The UI WebSocket contract is unchanged.

## Docker Compose

```bash
# MySQL bound to 127.0.0.1:3307 by default
docker compose --profile full --profile workers up -d
```

Set `WORKER_AUTH_TOKEN` (and MySQL passwords / `JWT_SECRET`) in `.env`.

## Semantics

- Pause / resume / update-load stay **segmented** (stop jobs → new segment), same as local.
- VU split uses floor + remainder across healthy non-busy workers.
- Without workers, `distributed` starts fail with a clear error; `auto` falls back to local.
- Job queue persists to `data/worker-jobs.json` by default (disable with `JOB_QUEUE_PERSIST=0`).
  Pending jobs survive control-plane restarts; in-flight `running` jobs are re-queued as `pending`.
- The control plane takes `data/control-plane.lock` so only one UI process owns shared state.
  Set `ALLOW_MULTI_INSTANCE=1` only if you accept split-brain risk (not recommended).
