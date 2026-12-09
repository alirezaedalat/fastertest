/**
 * API Routes
 * REST API endpoints for test management + auth + admin
 */

import { Router } from 'express';
import { sanitizeBody } from '../middleware/validation.js';
import { useMysqlStorage, pingPool } from '../db/index.js';
import { getK6Info } from '../k6Info.js';
import { createPausedExclusiveHelpers } from './helpers/routeHelpers.js';
import { registerAuthRoutes } from './authRoutes.js';
import { registerAdminRoutes } from './adminRoutes.js';
import { registerTestRoutes } from './testRoutes.js';

/**
 * @param {import('../testManager.js').TestManager} testManager
 * @param {import('ws').WebSocketServer} wss
 * @param {{ workerRegistry?: import('../worker/registry.js').WorkerRegistry }} [deps]
 */
export function apiRouter(testManager, wss, deps = {}) {
  const router = Router();
  const { pausedExclusiveBlockMessage } = createPausedExclusiveHelpers();
  router.use(sanitizeBody);

  /** GET /api/health — public readiness probe (no auth). */
  router.get('/health', async (req, res) => {
    const k6 = await getK6Info();
    const data = {
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      storage: useMysqlStorage() ? 'mysql' : 'json',
      version: process.env.APP_VERSION || null,
      k6: {
        version: k6.version,
        source: k6.source,
      },
    };
    if (useMysqlStorage()) {
      try {
        data.db = (await pingPool()) ? 'up' : 'down';
      } catch {
        data.db = 'down';
        data.status = 'degraded';
      }
    }
    res.status(data.status === 'ok' ? 200 : 503).json({ success: data.status === 'ok', data });
  });

  /** GET /api/version — public build / engine metadata (no auth). */
  router.get('/version', async (req, res) => {
    const k6 = await getK6Info();
    res.json({
      success: true,
      data: {
        name: 'fastertest',
        version: process.env.APP_VERSION || null,
        k6Version: k6.version,
        k6Source: k6.source,
        node: process.version,
        storage: useMysqlStorage() ? 'mysql' : 'json',
      },
    });
  });

  const ctx = {
    testManager,
    wss,
    workerRegistry: deps.workerRegistry,
    pausedExclusiveBlockMessage,
  };

  registerAuthRoutes(router, ctx);
  registerAdminRoutes(router, ctx);
  registerTestRoutes(router, ctx);

  return router;
}
