/**
 * Resolve client IP — honor X-Forwarded-For only when TRUST_PROXY is set.
 */

/**
 * @param {import('express').Request} req
 * @returns {string}
 */
export function getClientIp(req) {
  if (process.env.TRUST_PROXY) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.length > 0) {
      return xff.split(',')[0].trim() || req.ip || 'unknown';
    }
    if (Array.isArray(xff) && xff[0]) {
      return String(xff[0]).split(',')[0].trim();
    }
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}
