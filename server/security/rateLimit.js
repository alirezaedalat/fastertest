/**
 * Lightweight per-IP sliding-window rate limiters with standard headers.
 */

/**
 * @param {{ windowMs: number, max: number, name?: string }} opts
 */
export function createRateLimiter({ windowMs, max, name = 'api' }) {
  /** @type {Map<string, number[]>} */
  const hits = new Map();

  function prune(now) {
    if (Math.random() > 0.02) {
      return;
    }
    for (const [id, timestamps] of hits) {
      const recent = timestamps.filter((t) => now - t < windowMs);
      if (recent.length === 0) {
        hits.delete(id);
      } else {
        hits.set(id, recent);
      }
    }
  }

  /**
   * Express middleware. Uses req.clientIp if set, else req.ip.
   */
  function middleware(req, res, next) {
    const id = req.clientIp || req.ip || 'unknown';
    const now = Date.now();
    prune(now);
    const recent = (hits.get(id) || []).filter((t) => now - t < windowMs);
    const remaining = Math.max(0, max - recent.length - 1);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, remaining)));
    res.setHeader('X-RateLimit-Policy', `${max};w=${Math.ceil(windowMs / 1000)};name=${name}`);
    if (recent.length >= max) {
      const retryAfter = Math.ceil((windowMs - (now - recent[0])) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfter)));
      return res.status(429).json({
        success: false,
        error: 'Too many requests. Please try again later.',
        retryAfter: Math.max(1, retryAfter),
      });
    }
    recent.push(now);
    hits.set(id, recent);
    return next();
  }

  middleware.reset = () => hits.clear();
  return middleware;
}

export const apiRateLimit = createRateLimiter({ windowMs: 60_000, max: 100, name: 'api' });
export const authRateLimit = createRateLimiter({ windowMs: 60_000, max: 20, name: 'auth' });
export const ticketRateLimit = createRateLimiter({ windowMs: 60_000, max: 30, name: 'ws-ticket' });
