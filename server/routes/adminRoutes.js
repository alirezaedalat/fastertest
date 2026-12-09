/**
 * Admin API routes
 */

import { requireAuth, requireAdmin, signToken } from '../middleware/auth.js';
import {
  getAllUsers,
  findById,
  createUser,
  updateUser,
  setUserBanned,
  deleteUser,
  bumpTokenVersion,
  banAllNonAdminUsers,
  unbanAllUsers,
} from '../userStore.js';
import { getGlobalLoginBan, setGlobalLoginBan } from '../accessControlStore.js';
import {
  getAllInvites,
  createInvite,
  getInviteByToken,
  peekInviteByToken,
  consumeInvite,
  revokeInvite,
} from '../inviteStore.js';
import {
  appendAudit,
  getAuditLog,
  clearAuditLog,
  getClientIp,
  parseOs,
  parseBrowser,
} from '../auditStore.js';
import { createReset, getResetByToken, consumeReset } from '../resetStore.js';
import { assertEmailAllowed } from '../emailPolicy.js';
import {
  logRouteFailure,
  validatePasswordStrength,
  safeError,
  kickUser,
  kickNonAdminSockets,
  APP_BASE_URL,
} from './helpers/routeHelpers.js';
import { listWorkersHandler } from './internalWorkers.js';

/**
 * @param {import('express').Router} router
 * @param {{
 *   testManager: import('../testManager.js').TestManager,
 *   wss: import('ws').WebSocketServer,
 *   workerRegistry?: import('../worker/registry.js').WorkerRegistry,
 *   pausedExclusiveBlockMessage: (user: object, status: object) => string | null,
 * }} ctx
 */
export function registerAdminRoutes(router, ctx) {
  if (ctx.workerRegistry) {
    router.get('/admin/workers', requireAuth, requireAdmin, listWorkersHandler(ctx.workerRegistry));
  }

  // ─── Admin: user management (admin role only) ──────────────────────────────

  /** GET /api/admin/users */
  router.get('/admin/users', requireAuth, requireAdmin, async (req, res) => {
    try {
      res.json({ success: true, data: await getAllUsers() });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  /** GET /api/admin/access — global login suspension flag */
  router.get('/admin/access', requireAuth, requireAdmin, async (req, res) => {
    try {
      res.json({ success: true, data: { globalLoginBan: await getGlobalLoginBan() } });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  /** PUT /api/admin/access/global-ban — suspend logins for everyone except admins */
  router.put('/admin/access/global-ban', requireAuth, requireAdmin, async (req, res) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      await setGlobalLoginBan(enabled);
      void appendAudit({
        type: enabled ? 'global_login_ban_enabled' : 'global_login_ban_disabled',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { enabled },
      });
      if (enabled) {
        kickNonAdminSockets(ctx.wss);
      }
      res.json({ success: true, data: { globalLoginBan: enabled } });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  /** POST /api/admin/users/ban-all — suspend all non-admin accounts (admin role is never banned) */
  router.post('/admin/users/ban-all', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { bannedCount } = await banAllNonAdminUsers();
      void appendAudit({
        type: 'users_ban_all',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { bannedCount, scope: 'non_admin_only' },
      });
      const suspendMsg =
        'Your account has been suspended. You cannot use this platform until an administrator removes the ban.';
      for (const u of await getAllUsers()) {
        if (u.role !== 'admin' && u.banned) {
          kickUser(ctx.wss, u.id, suspendMsg);
        }
      }
      res.json({ success: true, data: { bannedCount } });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  /** POST /api/admin/users/unban-all — clear banned on every account */
  router.post('/admin/users/unban-all', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { unbannedCount } = await unbanAllUsers();
      void appendAudit({
        type: 'users_unban_all',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { unbannedCount },
      });
      res.json({ success: true, data: { unbannedCount } });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  /** POST /api/admin/users */
  router.post('/admin/users', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { username, password, role, email, permissions, limits } = req.body;
      if (!username || !password) {
        return res.status(400).json({ success: false, error: 'Username and password required' });
      }
      const pwErr = validatePasswordStrength(password);
      if (pwErr) {
        return res.status(400).json({ success: false, error: pwErr });
      }
      const VALID_ROLES = ['admin', 'tech-lead', 'developer', 'qa', 'pm'];
      if (!VALID_ROLES.includes(role)) {
        return res
          .status(400)
          .json({ success: false, error: `Role must be one of: ${VALID_ROLES.join(', ')}` });
      }
      if (email) {
        try {
          assertEmailAllowed(email);
        } catch (e) {
          return res.status(400).json({ success: false, error: e.message });
        }
      }
      const user = await createUser(
        username,
        password,
        role,
        email || '',
        permissions || { teams: [], modes: [] },
        limits || { enabled: false, maxVus: 50, maxDurationMinutes: 30 }
      );
      void appendAudit({
        type: 'user_created',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { targetUsername: username, targetRole: role, targetEmail: email || '' },
      });
      res.status(201).json({ success: true, data: user });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  /** PATCH /api/admin/users/:id/suspension — toggle banned only (avoids full PUT + id/boolean edge cases). */
  router.patch('/admin/users/:id/suspension', requireAuth, requireAdmin, async (req, res) => {
    try {
      const raw = req.body?.banned;
      if (typeof raw !== 'boolean') {
        return res
          .status(400)
          .json({ success: false, error: 'Body must include banned as a boolean' });
      }
      const user = await setUserBanned(req.params.id, raw);
      void appendAudit({
        type: 'user_updated',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { targetUsername: user.username, targetRole: user.role, banned: user.banned },
      });
      const suspendMsg =
        'Your account has been suspended. You cannot use this platform until an administrator removes the ban.';
      kickUser(ctx.wss, req.params.id, user.banned ? suspendMsg : undefined);
      res.json({ success: true, data: user });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  /** PUT /api/admin/users/:id */
  router.put('/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { email } = req.body;
      if (email) {
        try {
          assertEmailAllowed(email);
        } catch (e) {
          return res.status(400).json({ success: false, error: e.message });
        }
      }
      const user = await updateUser(req.params.id, req.body);
      void appendAudit({
        type: 'user_updated',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { targetUsername: user.username, targetRole: user.role, banned: user.banned },
      });
      // Immediately close any open WebSocket for the updated user so their
      // browser receives the close event and redirects to the login page.
      const suspendMsg =
        'Your account has been suspended. You cannot use this platform until an administrator removes the ban.';
      kickUser(ctx.wss, req.params.id, user.banned ? suspendMsg : undefined);
      res.json({ success: true, data: user });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  /** DELETE /api/admin/users/:id */
  router.delete('/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      // Prevent self-delete
      if (req.params.id === req.user.id) {
        return res.status(400).json({ success: false, error: 'Cannot delete your own account' });
      }
      const targetUser = await deleteUser(req.params.id);
      void appendAudit({
        type: 'user_deleted',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: {
          targetUsername: targetUser?.username || req.params.id,
          targetRole: targetUser?.role,
        },
      });
      res.json({ success: true });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  // ─── Password reset ───────────────────────────────────────────────────────

  /** POST /api/admin/users/:id/reset-link — admin generates a reset link */
  router.post('/admin/users/:id/reset-link', requireAuth, requireAdmin, async (req, res) => {
    try {
      const user = await findById(req.params.id);
      if (!user) {
        return res.status(404).json({ success: false, error: 'User not found' });
      }
      const entry = await createReset(user.id, user.username);
      // SECURITY: Use APP_BASE_URL (set via env) to prevent Host-header injection.
      const link = `${APP_BASE_URL}/reset?token=${entry.token}`;
      void appendAudit({
        type: 'reset_link_created',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { targetUsername: user.username },
      });
      res.json({ success: true, data: { link, expiresAt: entry.expiresAt } });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  /** GET /api/reset/:token — validate a reset token (public) */
  router.get('/reset/:token', async (req, res) => {
    const entry = await getResetByToken(req.params.token);
    if (!entry) {
      return res.status(400).json({ success: false, error: 'Reset link is invalid or expired' });
    }
    res.json({ success: true, data: { username: entry.username } });
  });

  /** POST /api/reset/:token — submit new password (public) */
  router.post('/reset/:token', async (req, res) => {
    try {
      const entry = await getResetByToken(req.params.token);
      if (!entry) {
        return res.status(400).json({ success: false, error: 'Reset link is invalid or expired' });
      }
      const acct = await findById(entry.userId);
      if (acct?.banned) {
        return res.status(403).json({
          success: false,
          error:
            'This account is suspended. Password cannot be changed until an administrator removes the suspension.',
        });
      }
      const { password } = req.body;
      const pwErr = validatePasswordStrength(password);
      if (pwErr) {
        return res.status(400).json({ success: false, error: pwErr });
      }
      await updateUser(entry.userId, { password });
      await consumeReset(entry.token);
      void appendAudit({
        type: 'password_reset',
        userId: entry.userId,
        username: entry.username,
        role: '',
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
      });
      res.json({ success: true });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  // ─── Invites (admin only to create/list/revoke; public to validate/accept) ─

  /** GET /api/admin/invites — list all pending invites */
  router.get('/admin/invites', requireAuth, requireAdmin, async (req, res) => {
    try {
      res.json({ success: true, data: await getAllInvites() });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  /** POST /api/admin/invites — create invite link */
  router.post('/admin/invites', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { email, role, permissions, limits } = req.body;
      if (!email) {
        return res.status(400).json({ success: false, error: 'Email is required' });
      }
      const INVITE_VALID_ROLES = ['admin', 'tech-lead', 'developer', 'qa', 'pm'];
      const inviteRole = role || 'developer';
      if (!INVITE_VALID_ROLES.includes(inviteRole)) {
        return res
          .status(400)
          .json({ success: false, error: `Role must be one of: ${INVITE_VALID_ROLES.join(', ')}` });
      }
      const invite = await createInvite(
        email,
        inviteRole,
        req.user.username,
        permissions || { teams: [], modes: [] },
        limits || { enabled: false, maxVus: 50, maxDurationMinutes: 30 }
      );
      // SECURITY: Use APP_BASE_URL (set via env) to prevent Host-header injection.
      const link = `${APP_BASE_URL}/invite?token=${invite.token}`;
      void appendAudit({
        type: 'invite_created',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { targetEmail: email, targetRole: role || 'developer' },
      });
      res.status(201).json({ success: true, data: { ...invite, link } });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  /** DELETE /api/admin/invites/:token — revoke an invite */
  router.delete('/admin/invites/:token', requireAuth, requireAdmin, async (req, res) => {
    try {
      const revoked = await revokeInvite(req.params.token);
      void appendAudit({
        type: 'invite_revoked',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { targetEmail: revoked?.email, targetRole: revoked?.role },
      });
      res.json({ success: true });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  /** GET /api/invite/:token — validate token (public) */
  router.get('/invite/:token', async (req, res) => {
    const peek = await peekInviteByToken(req.params.token);
    if (peek.status === 'missing' || peek.status === 'expired') {
      return res.status(404).json({ success: false, error: 'Invite link is invalid or expired' });
    }
    if (peek.status === 'used') {
      return res.json({
        success: true,
        data: {
          email: peek.invite.email,
          role: peek.invite.role,
          alreadyUsed: true,
        },
      });
    }
    res.json({ success: true, data: { email: peek.invite.email, role: peek.invite.role } });
  });

  /** POST /api/invite/:token/accept — complete registration (public) */
  router.post('/invite/:token/accept', async (req, res) => {
    try {
      const invite = await getInviteByToken(req.params.token);
      if (!invite) {
        return res.status(400).json({ success: false, error: 'Invite link is invalid or expired' });
      }

      const { username, password } = req.body;
      if (!username || !password) {
        return res
          .status(400)
          .json({ success: false, error: 'Username and password are required' });
      }
      // Username: 3-32 chars, letters/numbers/dot/underscore/hyphen only
      if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
        return res.status(400).json({
          success: false,
          error:
            'Username must be 3–32 characters and may only contain letters, numbers, dots, underscores, and hyphens.',
        });
      }
      const pwErr = validatePasswordStrength(password);
      if (pwErr) {
        return res.status(400).json({ success: false, error: pwErr });
      }

      const user = await createUser(
        username,
        password,
        invite.role,
        invite.email,
        invite.permissions || { teams: [], modes: [] },
        invite.limits || { enabled: false, maxVus: 50, maxDurationMinutes: 30 }
      );
      await consumeInvite(invite.token);
      void appendAudit({
        type: 'invite_accepted',
        userId: user.id,
        username: user.username,
        role: user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
        details: { targetEmail: invite.email, invitedBy: invite.createdBy },
      });

      const sessionUser = await bumpTokenVersion(user.id);
      const token = signToken({
        id: sessionUser.id,
        username: sessionUser.username,
        role: sessionUser.role,
        tokenVersion: sessionUser.tokenVersion ?? 1,
        permissions: sessionUser.permissions || { teams: [], modes: [] },
        limits: sessionUser.limits || { enabled: false, maxVus: 50, maxDurationMinutes: 30 },
      });
      res.status(201).json({ success: true, data: { token, user: sessionUser } });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 400);
      res.status(400).json({ success: false, error: safeError(error) });
    }
  });

  // ─── Audit log (admin only) ───────────────────────────────────────────────

  /** GET /api/admin/audit */
  router.get('/admin/audit', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { limit, type, username, search } = req.query;
      const parsedLimit = parseInt(limit, 10);
      const entries = await getAuditLog({
        limit: limit && !isNaN(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 1000) : 200,
        type: type || undefined,
        username: username || undefined,
        search: search || undefined,
      });
      res.json({ success: true, data: entries });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });

  /** DELETE /api/admin/audit — clear all log entries (requires ?confirm=yes) */
  router.delete('/admin/audit', requireAuth, requireAdmin, async (req, res) => {
    try {
      // SECURITY: Require explicit confirmation to prevent accidental (or malicious)
      // log deletion. Pass ?confirm=yes in the query string to proceed.
      if (req.query.confirm !== 'yes') {
        return res.status(400).json({
          success: false,
          error: 'Pass ?confirm=yes to permanently delete all audit log entries.',
        });
      }
      await clearAuditLog();
      void appendAudit({
        type: 'audit_cleared',
        userId: req.user.id,
        username: req.user.username,
        role: req.user.role,
        ip: getClientIp(req),
        os: parseOs(req.headers['user-agent']),
        browser: parseBrowser(req.headers['user-agent']),
      });
      res.json({ success: true });
    } catch (error) {
      logRouteFailure(req, error, 'api_handler_error', 500);
      res.status(500).json({ success: false, error: safeError(error) });
    }
  });
}
