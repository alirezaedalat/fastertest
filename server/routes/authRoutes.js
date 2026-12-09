/**
 * Auth API routes
 */

import { requireAuth, signToken } from '../middleware/auth.js';
import { findById, verifyPassword, bumpTokenVersion, omitPassword } from '../userStore.js';
import { getGlobalLoginBan } from '../accessControlStore.js';
import { appendAudit, getClientIp, parseOs, parseBrowser } from '../auditStore.js';
import {
  logRouteFailure,
  checkLoginLock,
  recordLoginFailure,
  clearLoginAttempts,
  checkIpLoginLock,
  recordIpLoginFailure,
  clearIpLoginAttempts,
  safeError,
  kickUser,
} from './helpers/routeHelpers.js';
import { issueWsTicket } from '../security/wsTicketStore.js';
import { authRateLimit, ticketRateLimit } from '../security/rateLimit.js';

/**
 * @param {import('express').Router} router
 * @param {{
 *   testManager: import('../testManager.js').TestManager,
 *   wss: import('ws').WebSocketServer,
 *   workerRegistry?: import('../worker/registry.js').WorkerRegistry,
 *   pausedExclusiveBlockMessage: (user: object, status: object) => string | null,
 * }} ctx
 */
export function registerAuthRoutes(router, ctx) {
  // ─── Auth ──────────────────────────────────────────────────────────────────

  /** POST /api/auth/ws-ticket — short-lived one-time ticket for WebSocket upgrade */
  router.post('/auth/ws-ticket', requireAuth, ticketRateLimit, async (req, res) => {
    try {
      const ticket = issueWsTicket(req.user);
      res.json({ success: true, data: { ticket, expiresInSec: 60 } });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  /** POST /api/auth/login */
  router.post('/auth/login', authRateLimit, async (req, res) => {
    try {
      const { username, password } = req.body;
      if (!username || !password) {
        return res.status(400).json({ success: false, error: 'Username and password required' });
      }

      // SECURITY: per-IP lock first (prevents targeted account-lockout DoS)
      const clientIp = getClientIp(req);
      const ipLockMsg = checkIpLoginLock(clientIp);
      if (ipLockMsg) {
        return res.status(429).json({ success: false, error: ipLockMsg });
      }

      // SECURITY: per-username brute-force lockout
      const lockMsg = checkLoginLock(username);
      if (lockMsg) {
        return res.status(429).json({ success: false, error: lockMsg });
      }

      const user = await verifyPassword(username, password);
      if (!user) {
        recordLoginFailure(username);
        recordIpLoginFailure(clientIp);
        void appendAudit({
          type: 'login_failed',
          username,
          ip: getClientIp(req),
          os: parseOs(req.headers['user-agent']),
          browser: parseBrowser(req.headers['user-agent']),
          ua: req.headers['user-agent'] || '',
        });
        return res.status(401).json({ success: false, error: 'Invalid username or password' });
      }

      if (user.banned && user.role !== 'admin') {
        void appendAudit({
          type: 'login_denied_banned',
          username: user.username,
          userId: user.id,
          ip: getClientIp(req),
          os: parseOs(req.headers['user-agent']),
          browser: parseBrowser(req.headers['user-agent']),
          ua: req.headers['user-agent'] || '',
        });
        return res.status(403).json({
          success: false,
          error: 'This account has been suspended. Contact an administrator.',
        });
      }
      if ((await getGlobalLoginBan()) && user.role !== 'admin') {
        void appendAudit({
          type: 'login_denied_global_ban',
          username: user.username,
          userId: user.id,
          role: user.role,
          ip: getClientIp(req),
          os: parseOs(req.headers['user-agent']),
          browser: parseBrowser(req.headers['user-agent']),
          ua: req.headers['user-agent'] || '',
        });
        return res.status(403).json({
          success: false,
          error:
            'Logins are temporarily suspended for your account type. Only administrators may sign in.',
        });
      }

      clearLoginAttempts(username);
      clearIpLoginAttempts(clientIp);
      // Single session per user: invalidate prior JWTs and disconnect other browsers/tabs.
      const sessionUser = await bumpTokenVersion(user.id);
      kickUser(
        ctx.wss,
        user.id,
        'Signed in from another browser or device. This session was closed.'
      );
      const token = signToken({
        id: sessionUser.id,
        username: sessionUser.username,
        role: sessionUser.role,
        tokenVersion: sessionUser.tokenVersion ?? 1,
        permissions: sessionUser.permissions || { teams: [], modes: [] },
        limits: sessionUser.limits || { enabled: false, maxVus: 50, maxDurationMinutes: 30 },
      });
      void appendAudit({
        type: 'login',
        userId: sessionUser.id,
        username: sessionUser.username,
        role: sessionUser.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        ua: req.headers['user-agent'] || '',
      });
      res.json({ success: true, data: { token, user: sessionUser } });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  /** GET /api/auth/me — returns fresh user info from store (not stale JWT payload) */
  router.get('/auth/me', requireAuth, async (req, res) => {
    const fresh = await findById(req.user.id);
    if (!fresh) {
      return res.status(401).json({ success: false, error: 'User not found' });
    }
    res.json({ success: true, data: omitPassword(fresh) });
  });
}
