# Executors

## LocalK6Executor

`server/executor/localK6Executor.js` centralizes k6 spawning (`spawnK6`, `K6_BIN`, Node fake scripts).

**TestManager integration (future):** construct one shared `LocalK6Executor` (or inject via constructor option), replace inline `spawnK6(...)` with:

```js
const { jobId, process } = localExecutor.start({ k6Args, spawnEnv, cwd, jobId: testId });
this.currentTest.process = process;
localExecutor.on('stdout', (id, chunk) => { /* same as today */ });
```

Use `localExecutor.stop(testId)` instead of `process.kill()` for pause/stop flows.

## DistributedExecutor

`server/executor/distributedExecutor.js` shards `segmentSpec.totalVus` across `WorkerRegistry.listHealthy()` workers and enqueues jobs on `JobQueue`. Workers run k6 via `server/worker/agent.js`.

Wire in the app process:

1. `const registry = new WorkerRegistry()`
2. `const jobQueue = new JobQueue()`
3. `app.use('/api/internal/workers', internalWorkersRouter(registry, jobQueue))`
4. When `EXECUTION_MODE` is `distributed`, use `DistributedExecutor` instead of `LocalK6Executor` as the `RunExecutor` for segment starts.