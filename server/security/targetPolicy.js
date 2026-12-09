/**
 * Target URL / SSRF policy for cURL imports and resolvable BASE_URL values.
 *
 * Blocks private, link-local, and cloud metadata addresses by default.
 * Configure with TARGET_ALLOWLIST / TARGET_DENYLIST (comma-separated hostnames or CIDR-ish prefixes).
 * Set TARGET_ALLOW_PRIVATE=1 to permit RFC1918 (lab use only).
 */

import { isIP } from 'net';

const METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'kubernetes.default',
  'kubernetes.default.svc',
]);

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost']);

/**
 * @param {string} raw
 * @returns {string[]}
 */
function parseList(raw) {
  if (!raw || typeof raw !== 'string') {
    return [];
  }
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function allowPrivate() {
  return process.env.TARGET_ALLOW_PRIVATE === '1' || process.env.TARGET_ALLOW_PRIVATE === 'true';
}

/**
 * @param {string} hostname
 */
function isBlockedHostname(hostname) {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (BLOCKED_HOSTNAMES.has(h) || METADATA_HOSTS.has(h)) {
    return true;
  }
  if (h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  return false;
}

/**
 * @param {string} ip
 */
export function isPrivateOrSpecialIp(ip) {
  if (!ip || !isIP(ip)) {
    return false;
  }
  if (ip === '::1' || ip === '0.0.0.0' || ip === '::') {
    return true;
  }
  // IPv4-mapped IPv6
  if (ip.startsWith('::ffff:')) {
    return isPrivateOrSpecialIp(ip.slice(7));
  }
  if (isIP(ip) === 6) {
    const lower = ip.toLowerCase();
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
    return false;
  }
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true; // CGNAT
  }
  return false;
}

/**
 * @param {string} urlString
 * @returns {{ ok: true, url: URL } | { ok: false, error: string }}
 */
export function assertTargetUrlAllowed(urlString) {
  if (!urlString || typeof urlString !== 'string') {
    return { ok: false, error: 'Target URL is required' };
  }
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return { ok: false, error: 'Invalid target URL' };
  }
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) {
    return { ok: false, error: 'Only http, https, ws, and wss targets are allowed' };
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const denylist = parseList(process.env.TARGET_DENYLIST);
  const allowlist = parseList(process.env.TARGET_ALLOWLIST);

  if (denylist.some((d) => host === d || host.endsWith(`.${d}`))) {
    return { ok: false, error: `Target host "${host}" is denied by policy` };
  }

  if (allowlist.length > 0) {
    const allowed = allowlist.some((a) => host === a || host.endsWith(`.${a}`));
    if (!allowed) {
      return { ok: false, error: `Target host "${host}" is not on TARGET_ALLOWLIST` };
    }
    return { ok: true, url };
  }

  if (isBlockedHostname(host)) {
    return { ok: false, error: `Target host "${host}" is blocked by SSRF policy` };
  }

  if (isIP(host) && isPrivateOrSpecialIp(host) && !allowPrivate()) {
    return {
      ok: false,
      error: `Private/link-local IP "${host}" is blocked (set TARGET_ALLOW_PRIVATE=1 for lab use)`,
    };
  }

  return { ok: true, url };
}

/**
 * Extract http(s) URLs from text and validate each.
 * @param {string} text
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function assertUrlsInTextAllowed(text) {
  if (!text || typeof text !== 'string') {
    return { ok: true };
  }
  const re = /(?:https?|wss?):\/\/[^\s"'\\]+/gi;
  const matches = text.match(re) || [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[,;)\]}]+$/, '');
    const result = assertTargetUrlAllowed(cleaned);
    if (!result.ok) {
      return result;
    }
  }
  return { ok: true };
}
