/**
 * Test API routes
 */

import {
  validateStartTest,
  validateUpdateLoad,
  validateHistoryQuery,
  validateTestId,
} from '../middleware/validation.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { appendAudit, getClientIp, parseOs, parseBrowser } from '../auditStore.js';
import {
  logRouteFailure,
  safeError,
  requireMode,
  checkLimits,
  checkTeamAccess,
  canControlRun,
  isPrivilegedRole,
} from './helpers/routeHelpers.js';
import { assertTargetUrlAllowed } from '../security/targetPolicy.js';
import { assertRunBaseUrlAllowed } from '../security/customEnvPolicy.js';
import { assertScenarioFileTargetsAllowed } from '../security/scenarioTargetScan.js';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const SCENARIOS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../tests/scenarios');

/**
 * @param {import('express').Router} router
 * @param {{
 *   testManager: import('../testManager.js').TestManager,
 *   wss: import('ws').WebSocketServer,
 *   workerRegistry?: import('../worker/registry.js').WorkerRegistry,
 *   pausedExclusiveBlockMessage: (user: object, status: object) => string | null,
 * }} ctx
 */
export function registerTestRoutes(router, ctx) {
  // ─── Test management (requires auth) ──────────────────────────────────────

  router.get('/tests', requireAuth, (req, res) => {
    try {
      let tests = ctx.testManager.getAvailableTests();
      const { role, permissions } = req.user;
      if (!isPrivilegedRole(role)) {
        const allowedTeams = permissions?.teams || [];
        if (allowedTeams.length > 0) {
          tests = tests.filter((t) => t.team && allowedTeams.includes(t.team));
        } else {
          // Fail-closed: empty teams → only unteamed scenarios
          tests = tests.filter((t) => !t.team);
        }
      }
      res.json({ success: true, data: tests });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  router.get('/status', requireAuth, (req, res) => {
    try {
      res.json({ success: true, data: ctx.testManager.getStatus() });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  // Mark current user as preparing a new test (clicked "New Test")
  router.post('/tests/prepare', requireAuth, (req, res) => {
    const status = ctx.testManager.getStatus();
    if (status.running) {
      return res.status(409).json({ success: false, error: 'A test is already running' });
    }
    const pausedBlock = ctx.pausedExclusiveBlockMessage(req.user, status);
    if (pausedBlock) {
      return res.status(403).json({ success: false, error: pausedBlock });
    }
    ctx.testManager.setPreparing({ id: req.user.id, username: req.user.username });
    res.json({ success: true });
  });

  // Cancel preparing state (user navigated away or cancelled; admin may clear anyone's lock)
  router.post('/tests/cancel-prepare', requireAuth, (req, res) => {
    const preparing = ctx.testManager.preparingUser;
    const privileged = req.user.role === 'admin';
    if (preparing && (privileged || preparing.id === req.user.id)) {
      ctx.testManager.clearPreparing();
    }
    res.json({ success: true });
  });

  router.post(
    '/tests/start',
    requireAuth,
    requireMode('scenario'),
    validateStartTest,
    async (req, res) => {
      try {
        const { testId, options } = req.body;

        // SECURITY: Re-validate team access on start (fail-closed empty teams).
        {
          const allTests = ctx.testManager.getAvailableTests();
          const target = allTests.find((t) => t.id === testId);
          if (!target) {
            return res.status(404).json({ success: false, error: 'Test not found' });
          }
          const teamErr = checkTeamAccess(req.user, target);
          if (teamErr) {
            return res.status(403).json({ success: false, error: teamErr });
          }
        }

        const limitErr = checkLimits(req.user, options);
        if (limitErr) {
          return res.status(403).json({ success: false, error: limitErr });
        }

        const baseCheck = assertRunBaseUrlAllowed(options || {});
        if (!baseCheck.ok) {
          return res.status(400).json({ success: false, error: baseCheck.error });
        }
        const scenarioFile = join(SCENARIOS_DIR, `${testId}.js`);
        const fileCheck = assertScenarioFileTargetsAllowed(scenarioFile);
        if (!fileCheck.ok) {
          return res.status(400).json({ success: false, error: fileCheck.error });
        }

        const status = ctx.testManager.getStatus();
        const pausedBlock = ctx.pausedExclusiveBlockMessage(req.user, status);
        if (pausedBlock) {
          return res.status(403).json({ success: false, error: pausedBlock });
        }

        const result = await ctx.testManager.startTest(testId, options || {}, {
          id: req.user.id,
          username: req.user.username,
        });
        void appendAudit({
          type: 'test_run',
          userId: req.user.id,
          username: req.user.username,
          role: req.user.role,
          ip: getClientIp(req),
          os: parseOs(req.headers['user-agent']),
          browser: parseBrowser(req.headers['user-agent']),
          details: {
            testName: testId,
            testType: 'scenario',
            vus: options?.vus,
            duration: options?.duration,
            env: options?.environment,
          },
        });
        res.json({ success: true, data: result });
      } catch (error) {
        logRouteFailure(req, error, 'api_handler_error', 400);
        res.status(400).json({ success: false, error: safeError(error) });
      }
    }
  );

  router.post('/tests/stop', requireAuth, (req, res) => {
    try {
      const status = ctx.testManager.getStatus();
      const needsStopAuth = status.running || status.pausedForResume;
      if (needsStopAuth && !canControlRun(req.user, status)) {
        return res.status(403).json({
          success: false,
          error:
            'Only the user who started the test, a tech-lead, or an admin can stop or discard it.',
        });
      }
      res.json({
        success: true,
        data: ctx.testManager.stopTest({ id: req.user.id, username: req.user.username }),
      });
    } catch (error) {
      logRouteFailure(req, error, 'api_stop_test_error', 400);
      res.status(400).json({ success: false, error: 'Failed to stop test' });
    }
  });

  /**
   * Merge partial POST /tests/update-load body with the active run's `status.options`
   * so changing only VUs or only duration keeps the other dimension from the server.
   */
  function mergeLoadUpdatePayload(body, status) {
    const o = status.options || {};
    let vus;
    if (body.vus !== undefined && body.vus !== null && body.vus !== '') {
      vus = Number(body.vus);
      if (!Number.isFinite(vus)) {
        throw new Error('Invalid vus');
      }
    } else if (o.vus != null && o.vus !== '') {
      vus = Number(o.vus);
    }
    if (vus === undefined || !Number.isFinite(vus)) {
      throw new Error('Could not determine VUs. Send vus or ensure the run has VUs set.');
    }

    let duration;
    if (
      body.duration !== undefined &&
      body.duration !== null &&
      String(body.duration).trim() !== ''
    ) {
      duration = String(body.duration).trim();
    } else {
      const fromOpts = o.segmentDuration || o.duration;
      duration =
        fromOpts != null && String(fromOpts).trim() !== '' ? String(fromOpts).trim() : null;
    }
    if (!duration) {
      throw new Error(
        'Could not determine segment duration. Send duration or ensure the run is active.'
      );
    }

    return { vus: Math.trunc(vus), duration };
  }

  /**
   * POST /api/tests/update-load — ramp up/down: new VUs + duration for the next k6 segment
   * (restarts the process; same logical run / merged results).
   * Body may include **vus** and/or **duration**; omitted fields are taken from the active run.
   */
  router.post(
    '/tests/update-load',
    requireAuth,
    requireMode('scenario'),
    validateUpdateLoad,
    async (req, res) => {
      try {
        const status = ctx.testManager.getStatus();
        if (!status.running || status.pausedForResume) {
          return res.status(400).json({
            success: false,
            error: 'No active running test to update.',
          });
        }
        if (!canControlRun(req.user, status)) {
          return res.status(403).json({
            success: false,
            error:
              'Only the user who started the test, a tech-lead, or an admin can change load while running.',
          });
        }
        const merged = mergeLoadUpdatePayload(req.body, status);
        const limitErr = checkLimits(req.user, {
          vus: merged.vus,
          duration: merged.duration,
        });
        if (limitErr) {
          return res.status(403).json({ success: false, error: limitErr });
        }
        const data = await ctx.testManager.updateRunningLoad(merged, {
          id: req.user.id,
          username: req.user.username,
        });
        void appendAudit({
          type: 'test_load_update',
          userId: req.user.id,
          username: req.user.username,
          role: req.user.role,
          ip: getClientIp(req),
          os: parseOs(req.headers['user-agent']),
          browser: parseBrowser(req.headers['user-agent']),
          details: {
            vus: merged.vus,
            duration: merged.duration,
            testId: status.testId,
          },
        });
        res.json({ success: true, data });
      } catch (error) {
        logRouteFailure(req, error, 'api_handler_error', 400);
        res.status(400).json({ success: false, error: safeError(error) });
      }
    }
  );

  router.post('/tests/pause', requireAuth, requireMode('scenario'), (req, res) => {
    try {
      const status = ctx.testManager.getStatus();
      if (status.running && !canControlRun(req.user, status)) {
        return res.status(403).json({
          success: false,
          error: 'Only the user who started the test, a tech-lead, or an admin can pause it.',
        });
      }
      const data = ctx.testManager.pauseTest({ id: req.user.id, username: req.user.username });
      void appendAudit({
        type: 'test_pause',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { testId: status.testId },
      });
      res.json({ success: true, data });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  router.post('/tests/resume', requireAuth, requireMode('scenario'), async (req, res) => {
    try {
      const status = ctx.testManager.getStatus();
      if (!status.pausedForResume) {
        return res.status(400).json({ success: false, error: 'No paused test to resume.' });
      }
      if (!canControlRun(req.user, status)) {
        return res.status(403).json({
          success: false,
          error: 'Only the user who started the test, a tech-lead, or an admin can resume it.',
        });
      }

      const limitErr = checkLimits(req.user, status.resumeInfo?.options || {});
      if (limitErr) {
        return res.status(403).json({ success: false, error: limitErr });
      }

      const result = await ctx.testManager.resumeTest({
        id: req.user.id,
        username: req.user.username,
      });
      void appendAudit({
        type: 'test_resume',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: {
          testName: status.resumeInfo?.scenarioTestId,
          vus: status.resumeInfo?.options?.vus,
          remainingMs: status.resumeInfo?.remainingMs,
        },
      });
      res.json({ success: true, data: result });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  router.get('/history', requireAuth, validateHistoryQuery, (req, res) => {
    try {
      const limit = parseInt(req.query.limit || '50', 10);
      res.json({ success: true, data: ctx.testManager.getHistory(limit) });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  function clearAllHistoryHandler(req, res) {
    try {
      const data = ctx.testManager.clearAllTestHistory();
      void appendAudit({
        type: 'history_cleared',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: {
          deletedCount: data.deletedCount,
          reportFilesRemoved: data.reportFilesRemoved,
        },
      });
      res.json({ success: true, data });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  }

  /**
   * POST /api/history/clear — wipe all entries and report files (admin only).
   * Prefer this over DELETE /history: many reverse proxies return HTML for bare DELETE.
   */
  router.post('/history/clear', requireAuth, requireAdmin, clearAllHistoryHandler);

  /** DELETE /api/history — same as POST /history/clear (admin only). */
  router.delete('/history', requireAuth, requireAdmin, clearAllHistoryHandler);

  function getHistoryEntry(testId) {
    return ctx.testManager.getHistory(1000).find((t) => t.id === testId) || null;
  }

  // View: any authenticated user may read results (team tool).
  router.get('/results/:testId', requireAuth, validateTestId, (req, res) => {
    try {
      res.json({ success: true, data: ctx.testManager.getTestResults(req.params.testId) });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 404);
      res.status(404).json({ success: false, error: safeError(error) });
    }
  });

  // Delete: only admin, tech-lead, or the user who started the test.
  function canDeleteHistoryEntry(req, entry) {
    if (!entry) {
      return false;
    }
    const { role } = req.user;
    if (role === 'admin' || role === 'tech-lead') {
      return true;
    }
    return entry.startedBy === req.user.id || entry.startedByUsername === req.user.username;
  }

  router.delete('/history/:testId', requireAuth, validateTestId, (req, res) => {
    try {
      const entry = getHistoryEntry(req.params.testId);
      if (!canDeleteHistoryEntry(req, entry)) {
        return res.status(403).json({ success: false, error: 'Access denied' });
      }
      res.json({ success: true, data: ctx.testManager.deleteTestHistory(req.params.testId) });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 404);
      res.status(404).json({ success: false, error: safeError(error) });
    }
  });

  router.post('/tests/curl', requireAuth, requireMode('curl'), async (req, res) => {
    try {
      const { testName, request, options } = req.body;
      if (!testName || !request) {
        return res
          .status(400)
          .json({ success: false, error: 'Test name and request data are required' });
      }
      if (!/^[a-z0-9-]+$/.test(testName)) {
        return res.status(400).json({
          success: false,
          error: 'Test name must contain only lowercase letters, numbers, and hyphens',
        });
      }
      const limitErr = checkLimits(req.user, options);
      if (limitErr) {
        return res.status(403).json({ success: false, error: limitErr });
      }
      if (request?.url) {
        const urlCheck = assertTargetUrlAllowed(request.url);
        if (!urlCheck.ok) {
          return res.status(400).json({ success: false, error: urlCheck.error });
        }
      }

      const result = await ctx.testManager.createCurlTest(testName, request, options || {});
      void appendAudit({
        type: 'curl_upload',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { testName, testType: 'curl', url: request?.url, method: request?.method },
      });
      res.json({ success: true, data: result });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  router.post('/tests/curl-chain', requireAuth, requireMode('curl'), async (req, res) => {
    try {
      const { testName, steps, options } = req.body;
      if (!testName || !Array.isArray(steps) || steps.length === 0) {
        return res
          .status(400)
          .json({ success: false, error: 'Test name and at least one step are required' });
      }
      if (!/^[a-z0-9-]+$/.test(testName)) {
        return res.status(400).json({
          success: false,
          error: 'Test name must contain only lowercase letters, numbers, and hyphens',
        });
      }
      for (const [i, step] of steps.entries()) {
        if (!step.url || !step.method) {
          return res
            .status(400)
            .json({ success: false, error: `Step ${i + 1} is missing url or method.` });
        }
        const urlCheck = assertTargetUrlAllowed(step.url);
        if (!urlCheck.ok) {
          return res
            .status(400)
            .json({ success: false, error: `Step ${i + 1}: ${urlCheck.error}` });
        }
      }
      const limitErr = checkLimits(req.user, options);
      if (limitErr) {
        return res.status(403).json({ success: false, error: limitErr });
      }

      const result = await ctx.testManager.createCurlChainTest(testName, steps, options || {});
      void appendAudit({
        type: 'curl_upload',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: {
          testName,
          testType: 'curl-chain',
          stepCount: steps.length,
          steps: steps.map((s) => ({ url: s.url, method: s.method })),
        },
      });
      res.json({ success: true, data: result });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  router.delete('/tests/:testId', requireAuth, requireAdmin, validateTestId, async (req, res) => {
    try {
      res.json({ success: true, data: await ctx.testManager.deleteTest(req.params.testId) });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });
}
