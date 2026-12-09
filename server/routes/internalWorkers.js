/**
 * Internal worker API (heartbeat, job poll, events).
 * @module server/routes/internalWorkers
 */

import { Router } from 'express';

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function workerAuthMiddleware(req, res, next) {
  const expected = process.env.WORKER_AUTH_TOKEN;
  if (!expected) {
    return res.status(503).json({
      error: 'Worker API disabled (WORKER_AUTH_TOKEN not configured)',
    });
  }
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match || match[1] !== expected) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

/**
 * @param {import('../worker/registry.js').WorkerRegistry} registry
 */
export function listWorkersHandler(registry) {
  return (_req, res) => {
    const workers = registry.list().map((w) => ({
      ...w,
      healthy: Date.now() - (w.lastHeartbeatAt || 0) < 30_000,
      ageMs: Date.now() - (w.lastHeartbeatAt || 0),
    }));
    res.json({ success: true, data: workers });
  };
}

/**
 * @param {import('../worker/registry.js').WorkerRegistry} registry
 * @param {import('../worker/jobQueue.js').JobQueue} jobQueue
 */
export function internalWorkersRouter(registry, jobQueue) {
  const router = Router();
  router.use(workerAuthMiddleware);

  router.get('/', listWorkersHandler(registry));

  router.post('/heartbeat', (req, res) => {
    const body = req.body || {};
    const { workerId } = body;
    if (!workerId || typeof workerId !== 'string') {
      return res.status(400).json({ error: 'workerId is required' });
    }
    const maxVus = Number(body.maxVus ?? process.env.WORKER_MAX_VUS ?? 0);
    const record = registry.heartbeat(workerId, {
      maxVus: Number.isFinite(maxVus) ? maxVus : 0,
      busy: Boolean(body.busy),
      meta: typeof body.meta === 'object' && body.meta ? body.meta : {},
    });
    res.json({ ok: true, worker: record });
  });

  router.get('/jobs/next', (req, res) => {
    const { workerId } = req.query;
    if (!workerId || typeof workerId !== 'string') {
      return res.status(400).json({ error: 'workerId query is required' });
    }
    const job = jobQueue.claimNext(workerId);
    if (!job) {
      return res.sendStatus(204);
    }
    registry.markBusy(workerId, true);
    res.json({ job });
  });

  router.post('/jobs/:id/events', (req, res) => {
    const jobId = req.params.id;
    const { type, data } = req.body || {};
    if (!type) {
      return res.status(400).json({ error: 'type is required' });
    }
    const ok = jobQueue.recordEvent(jobId, type, data);
    if (!ok) {
      return res.status(404).json({ error: 'job not found' });
    }
    if (type === 'exit') {
      const job = jobQueue.get(jobId);
      if (job) {
        registry.markBusy(job.workerId, false);
      }
    }
    res.json({ ok: true });
  });

  return router;
}

export { workerAuthMiddleware };
