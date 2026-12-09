/**
 * FasterTest UI Panel Server
 * Express.js server for managing and running k6 load tests via web UI
 * @module server
 */

import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { existsSync } from 'fs';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import { TestManager } from './testManager.js';
import { apiRouter } from './routes/api.js';
import { findById, getAllUsers } from './userStore.js';
import { getGlobalLoginBan } from './accessControlStore.js';
import { initStorage, useMysqlStorage, pingPool, closePool } from './db/index.js';
import { wsRoutine, wsWarn, wsError } from '../utils/wsLog.js';
import { logger } from '../utils/logger.js';
import { getK6Info } from './k6Info.js';
import { consumeWsTicket } from './security/wsTicketStore.js';
import { getClientIp } from './security/clientIp.js';
import { apiRateLimit } from './security/rateLimit.js';
import { WorkerRegistry } from './worker/registry.js';
import { JobQueue } from './worker/jobQueue.js';
import { internalWorkersRouter } from './routes/internalWorkers.js';
import { acquireControlPlaneLock, releaseControlPlaneLock } from './instanceLock.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load environment variables
dotenv.config();

const app = express();
const server = createServer(app);
const WS_MAX_PAYLOAD = Number(process.env.WS_MAX_PAYLOAD || 256 * 1024);
const WS_IDLE_MS = Number(process.env.WS_IDLE_MS || 120_000);
const WS_PER_USER_MAX = Number(process.env.WS_PER_USER_MAX || 5);

export const workerRegistry = new WorkerRegistry();
export const workerJobQueue = new JobQueue();

// Correlation id for HTTP (and echoed to clients) — use in `req.log` child loggers
app.use((req, res, next) => {
  const id = req.get('x-request-id') || randomUUID();
  req.id = id;
  res.setHeader('x-request-id', id);
  req.log = logger.child({ reqId: id });
  next();
});

// Optional one-line access log for /api (set LOG_HTTP=1)
if (process.env.LOG_HTTP === '1') {
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (!req.originalUrl.startsWith('/api')) {
        return;
      }
      (req.log || logger).info(
        {
          event: 'http_request',
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs: Date.now() - start,
        },
        'http_request'
      );
    });
    next();
  });
}

const PORT = process.env.UI_PORT || 3001;
const isProduction = process.env.NODE_ENV === 'production';

// Trust reverse-proxy headers (X-Forwarded-For) only when explicitly configured.
// Set TRUST_PROXY=1 (or a specific IP/CIDR) in .env when running behind nginx/caddy.
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : process.env.TRUST_PROXY);
}

// SECURITY: Restrict CORS to the configured application origin.
// Default: both localhost and 127.0.0.1 (same machine, different string origins).
// Set ALLOWED_ORIGINS (comma-separated) in .env for production.
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim())
  : [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`];

/** RFC1918 / loopback (and localhost) — used in dev so LAN URLs like http://172.20.x.x:PORT work without .env */
function isPrivateOrLocalHostname(hostname) {
  if (hostname === 'localhost') {
    return true;
  }
  const parts = hostname.split('.');
  if (parts.length !== 4) {
    return false;
  }
  const [a, b] = [Number(parts[0]), Number(parts[1])];
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return false;
  }
  if (a === 10) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 127) {
    return true;
  }
  return false;
}

/** In non-production, allow the UI served from a private/LAN host on the same port as this server */
function isDevLanUiOrigin(origin) {
  if (isProduction) {
    return false;
  }
  try {
    const u = new URL(origin);
    const expectedPort = String(PORT);
    const originPort = u.port || (u.protocol === 'https:' ? '443' : '80');
    if (originPort !== expectedPort) {
      return false;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return false;
    }
    return isPrivateOrLocalHostname(u.hostname);
  } catch {
    return false;
  }
}

function isOriginAllowed(origin) {
  if (!origin) {
    return true;
  }
  if (ALLOWED_ORIGINS.includes(origin)) {
    return true;
  }
  return isDevLanUiOrigin(origin);
}

const wss = new WebSocketServer({
  server,
  maxPayload: WS_MAX_PAYLOAD,
  verifyClient(info, done) {
    const origin = info.origin || info.req?.headers?.origin;
    if (origin && !isOriginAllowed(origin)) {
      done(false, 403, 'Origin not allowed');
      return;
    }
    done(true);
  },
});

/**
 * CSP connect-src: API/WebSocket must match allowed page origins (no global ws:/wss:).
 * Add CSP_CONNECT_SRC_EXTRA (comma-separated) for extra APIs, e.g. https://metrics.internal,wss://ws.internal
 */
function buildConnectSrc(allowedOrigins) {
  const out = new Set(["'self'"]);
  const addOrigin = (value) => {
    const t = value.trim();
    if (!t) {
      return;
    }
    out.add(t);
    try {
      const u = new URL(t);
      if (u.protocol === 'https:') {
        out.add(`wss://${u.host}`);
      } else if (u.protocol === 'http:') {
        out.add(`ws://${u.host}`);
      }
    } catch {
      // already a scheme-less or custom token — keep as-is
    }
  };
  for (const o of allowedOrigins) {
    addOrigin(o);
  }
  const extra = process.env.CSP_CONNECT_SRC_EXTRA;
  if (extra) {
    for (const part of extra.split(',')) {
      addOrigin(part);
    }
  }
  return [...out];
}

// Third-party origins still used by the frontend (Google Fonts only; Vue & Chart.js are self-hosted from node_modules)
const FONT_CDN_HOSTS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

// Self-hosted UI vendor scripts (avoids CDN outages, corporate blocks, and reduces third-party script exposure)
const publicRoot = join(__dirname, '../public');
const vueDist = join(__dirname, '../node_modules/vue/dist');
const chartDist = join(__dirname, '../node_modules/chart.js/dist');
const uiBundlePath = join(publicRoot, 'dist/dashboard.js');
const uiBundledIndexPath = join(publicRoot, 'index.bundled.html');

/** Production bundle from `npm run build:ui` (minified Vue + Chart + app). */
function useUiProductionBundle() {
  if (process.env.UI_USE_BUNDLE === '0') {
    return false;
  }
  if (!existsSync(uiBundlePath) || !existsSync(uiBundledIndexPath)) {
    return false;
  }
  return isProduction || process.env.UI_USE_BUNDLE === '1';
}

const uiBundleActive = useUiProductionBundle();

app.disable('x-powered-by');

// Security headers
app.use(
  helmet({
    strictTransportSecurity: isProduction ? undefined : false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", ...(uiBundleActive ? [] : ["'unsafe-eval'"])], // eval only for Vue global dev build
        styleSrc: ["'self'", "'unsafe-inline'", ...FONT_CDN_HOSTS],
        fontSrc: ["'self'", ...FONT_CDN_HOSTS],
        connectSrc: buildConnectSrc(ALLOWED_ORIGINS),
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        ...(isProduction ? {} : { upgradeInsecureRequests: null }),
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

// Restrict powerful browser features this app does not use (defense-in-depth).
app.use((req, res, next) => {
  res.setHeader(
    'Permissions-Policy',
    'accelerometer=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), xr-spatial-tracking=()'
  );
  next();
});

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow server-to-server / curl requests (no Origin header) and whitelisted origins
      if (!origin || ALLOWED_ORIGINS.includes(origin) || isDevLanUiOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`CORS: origin "${origin}" is not allowed`));
      }
    },
    credentials: false,
  })
);

// Static files served BEFORE the rate limiter so asset requests
// (app.js, styles.css, etc.) never consume API rate-limit quota.
const VENDOR_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 1 day; filenames are unhashed so avoid long immutable caches
app.use('/vendor/vue', express.static(vueDist, { maxAge: VENDOR_MAX_AGE_MS }));
app.use('/vendor/chart.js', express.static(chartDist, { maxAge: VENDOR_MAX_AGE_MS }));
app.use(express.static(publicRoot));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Attach client IP (TRUST_PROXY-aware) then rate-limit API traffic only
app.use((req, _res, next) => {
  req.clientIp = getClientIp(req);
  next();
});
app.use((req, res, next) => {
  if (!req.path.startsWith('/api') && !req.originalUrl?.startsWith('/api')) {
    return next();
  }
  return apiRateLimit(req, res, next);
});

// Initialize test manager
const testManager = new TestManager({
  workerRegistry,
  workerJobQueue,
});

// WebSocket: one-time ticket (?ticket=) — never put JWTs in the upgrade URL
wss.on('connection', (ws, req) => {
  void (async () => {
    try {
      const upgradeUrl = new URL(req.url || '/', 'http://localhost');
      // Redact ticket from any accidental log of req.url
      const ticket = upgradeUrl.searchParams.get('ticket');
      const consumed = ticket ? consumeWsTicket(ticket) : null;

      if (!consumed) {
        wsWarn('handshake_rejected', { reason: 'missing_or_invalid_ticket' });
        ws.close(1008, 'Unauthorized: valid ticket required');
        return;
      }

      const freshUser = await findById(consumed.userId);
      if (!freshUser || (freshUser.tokenVersion ?? 1) !== consumed.tokenVersion) {
        wsWarn('handshake_rejected', {
          reason: 'session_stale_or_unknown_user',
          userId: consumed.userId,
        });
        ws.close(1008, 'Session expired. Please log in again.');
        return;
      }

      if (freshUser.banned && freshUser.role !== 'admin') {
        wsWarn('handshake_rejected', {
          reason: 'account_banned',
          username: freshUser.username,
          userId: freshUser.id,
        });
        ws.close(1008, 'Account suspended');
        return;
      }
      if ((await getGlobalLoginBan()) && freshUser.role !== 'admin') {
        wsWarn('handshake_rejected', {
          reason: 'global_login_ban',
          username: freshUser.username,
          userId: freshUser.id,
        });
        ws.close(1008, 'Logins suspended');
        return;
      }

      let userConnCount = 0;
      for (const client of wss.clients) {
        if (
          client !== ws &&
          client.readyState === 1 &&
          String(client.user?.id) === String(freshUser.id)
        ) {
          userConnCount += 1;
        }
      }
      if (userConnCount >= WS_PER_USER_MAX) {
        wsWarn('handshake_rejected', {
          reason: 'per_user_connection_cap',
          userId: freshUser.id,
          cap: WS_PER_USER_MAX,
        });
        ws.close(1008, 'Too many WebSocket connections');
        return;
      }

      ws.user = freshUser;
      ws.traceId = randomUUID();
      ws.isAlive = true;

      ws.send(
        JSON.stringify({
          type: 'status',
          data: testManager.getStatus(),
        })
      );

      ws.on('pong', () => {
        ws.isAlive = true;
      });

      ws.on('message', (message) => {
        ws.isAlive = true;
        try {
          const data = JSON.parse(message);
          if (data.type === 'subscribe') {
            testManager.addSubscriber(ws);
          } else if (data.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
          }
        } catch (error) {
          wsWarn('client_message_invalid_json', {
            traceId: ws.traceId,
            username: ws.user?.username,
            userId: ws.user?.id,
            error: error.message,
          });
        }
      });

      ws.on('close', (code, reasonBuf) => {
        const reason = Buffer.isBuffer(reasonBuf)
          ? reasonBuf.toString('utf8')
          : String(reasonBuf || '');
        testManager.removeSubscriber(ws);
        const abnormal = code !== 1000 && code !== 1001;
        const fields = {
          traceId: ws.traceId,
          username: ws.user?.username,
          userId: ws.user?.id,
          closeCode: code,
          closeReason: reason.slice(0, 200),
          subscribers: testManager.getLiveSubscriberCount(),
        };
        if (abnormal) {
          wsWarn('socket_closed', { ...fields, note: 'non-normal_close_code' });
        } else {
          wsRoutine('socket_closed', fields);
        }
      });
    } catch (err) {
      wsError('connection_handler_error', { traceId: ws?.traceId, err });
      ws.close(1011, 'Internal error');
    }
  })();
});

const wsHeartbeat = setInterval(
  () => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        try {
          ws.terminate();
        } catch {
          /* ignore */
        }
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        /* ignore */
      }
    }
  },
  Math.min(WS_IDLE_MS, 30_000)
);
wsHeartbeat.unref?.();

// API routes — auth is enforced per-route inside apiRouter
app.use('/api/internal/workers', internalWorkersRouter(workerRegistry, workerJobQueue));
app.use('/api', apiRouter(testManager, wss, { workerRegistry }));

// Login page
app.get('/login', (req, res) => {
  res.sendFile(join(__dirname, '../public/login.html'));
});

// Invite acceptance page
app.get('/invite', (req, res) => {
  res.sendFile(join(__dirname, '../public/invite.html'));
});

app.get('/reset', (req, res) => {
  res.sendFile(join(__dirname, '../public/reset.html'));
});

// Main dashboard — bundled HTML in production when build:ui has been run
app.get('/', (req, res) => {
  const htmlFile = uiBundleActive ? 'index.bundled.html' : 'index.html';
  res.sendFile(join(publicRoot, htmlFile));
});

// Start server after storage is ready (MySQL migrate, or JSON no-op)
async function start() {
  const lock = acquireControlPlaneLock();
  if (!lock.ok) {
    logger.fatal(
      { event: 'instance_lock_failed', holderPid: lock.holderPid, err: lock.error },
      'instance_lock_failed'
    );
    process.exit(1);
  }
  if (lock.skipped) {
    logger.warn(
      { event: 'instance_lock_skipped', hint: 'ALLOW_MULTI_INSTANCE=1' },
      'instance_lock_skipped'
    );
  }

  try {
    const storage = await initStorage();
    logger.info(
      {
        event: 'storage_ready',
        backend: storage.backend,
        ...(storage.backend === 'mysql'
          ? { host: storage.host, port: storage.port, database: storage.database }
          : {}),
      },
      'storage_ready'
    );
  } catch (err) {
    logger.fatal({ event: 'storage_init_failed', err }, 'storage_init_failed');
    releaseControlPlaneLock();
    process.exit(1);
  }

  server.listen(PORT, async () => {
    const k6 = await getK6Info();
    logger.info(
      {
        event: 'server_listen',
        port: Number(PORT),
        url: `http://localhost:${PORT}`,
        logLevel: logger.level,
        uiBundle: uiBundleActive,
        storage: useMysqlStorage() ? 'mysql' : 'json',
        appVersion: process.env.APP_VERSION || null,
        k6Version: k6.version,
        k6Source: k6.source,
        executionMode: process.env.EXECUTION_MODE || 'local',
      },
      'server_listen'
    );
    try {
      const users = await getAllUsers();
      const emptyModes = users.filter(
        (u) =>
          u.role !== 'admin' &&
          u.role !== 'tech-lead' &&
          (!u.permissions?.modes || u.permissions.modes.length === 0)
      );
      if (emptyModes.length > 0) {
        logger.warn(
          {
            event: 'users_empty_modes',
            count: emptyModes.length,
            usernames: emptyModes.slice(0, 10).map((u) => u.username),
          },
          'Non-privileged users with empty modes cannot start tests — assign scenario/curl modes'
        );
      }
    } catch (err) {
      logger.warn(
        { event: 'users_empty_modes_check_failed', err },
        'users_empty_modes_check_failed'
      );
    }
  });
}

start();

const SHUTDOWN_FORCE_MS = Number(process.env.SHUTDOWN_FORCE_MS || 15000);
let shuttingDown = false;

async function gracefulShutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info({ event: 'shutdown_start', signal, forceMs: SHUTDOWN_FORCE_MS }, 'shutdown_start');

  const forceTimer = setTimeout(() => {
    logger.error({ event: 'shutdown_forced' }, 'shutdown_forced');
    process.exit(1);
  }, SHUTDOWN_FORCE_MS);
  forceTimer.unref?.();

  try {
    const status = testManager.getStatus();
    if (status.running || status.pausedForResume) {
      try {
        testManager.stopTest({ id: null, username: 'server-shutdown' });
      } catch (err) {
        logger.warn({ event: 'shutdown_stop_test_failed', err }, 'shutdown_stop_test_failed');
      }
      // Best-effort SIGKILL if child still alive after soft stop
      const child = testManager.currentTest?.process;
      if (child?.pid && !child.killed) {
        await new Promise((r) => {
          setTimeout(r, Math.min(5000, SHUTDOWN_FORCE_MS / 2));
        });
        try {
          process.kill(child.pid, 'SIGKILL');
        } catch {
          /* already exited */
        }
      }
    }
  } catch (err) {
    logger.warn({ event: 'shutdown_test_cleanup_failed', err }, 'shutdown_test_cleanup_failed');
  }

  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 5000);
    timer.unref?.();
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
  });

  try {
    for (const client of wss.clients) {
      try {
        client.close(1001, 'Server shutting down');
      } catch {
        /* ignore */
      }
    }
    wss.close();
  } catch (err) {
    logger.warn({ event: 'shutdown_ws_close_failed', err }, 'shutdown_ws_close_failed');
  }

  try {
    await closePool();
  } catch (err) {
    logger.warn({ event: 'shutdown_pool_close_failed', err }, 'shutdown_pool_close_failed');
  }

  clearTimeout(forceTimer);
  releaseControlPlaneLock();
  logger.info({ event: 'shutdown_complete', signal }, 'shutdown_complete');
  process.exit(0);
}

process.on('SIGTERM', () => {
  void gracefulShutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void gracefulShutdown('SIGINT');
});

// Handle server errors
server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    logger.fatal(
      {
        event: 'server_port_in_use',
        port: Number(PORT),
        hint: `lsof -ti:${PORT} | xargs kill -9 or set UI_PORT in .env`,
        err: error,
      },
      'server_port_in_use'
    );
    process.exit(1);
  } else {
    logger.fatal({ event: 'server_error', err: error }, 'server_error');
    process.exit(1);
  }
});

export { app, server, testManager, pingPool };
