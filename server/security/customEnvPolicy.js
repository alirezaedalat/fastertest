/**
 * Allowlist policy for k6 customEnv keys and minimal spawn environment.
 */

import { assertTargetUrlAllowed } from './targetPolicy.js';

/** Env keys whose values are treated as target URLs when they look like http(s). */
const URL_ENV_KEYS = new Set([
  'BASE_URL',
  'TARGET_URL',
  'API_URL',
  'API_BASE_URL',
  'ENDPOINT',
  'HOST_URL',
  'SERVICE_URL',
  'WS_URL',
  'WEBSOCKET_URL',
]);

const SAFE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
const BLOCKED_PREFIXES = ['LD_', 'DYLD_', 'NODE_', 'PYTHON', 'RUBY', 'PERL', 'PHP'];
const BLOCKED_EXACT = new Set([
  'PATH',
  'HOME',
  'USER',
  'SHELL',
  'IFS',
  'CDPATH',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'no_proxy',
  'K6_BIN',
  'JWT_SECRET',
  'MYSQL_PASSWORD',
  'MYSQL_ROOT_PASSWORD',
  'WORKER_AUTH_TOKEN',
  'WORKER_TOKEN',
]);
const BLOCKED_PROXY_PREFIXES = ['PROXY', 'CURL_', 'GIT_', 'NPM_', 'PIP_'];

const MAX_CUSTOM_ENV_KEYS = 32;
const MAX_CUSTOM_ENV_VALUE_CHARS = 4096;

/** Keys that may appear in the minimal k6 spawn env when present on the server. */
const PASSTHROUGH_KEYS = [
  'PATH',
  'HOME',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LANG',
  'LC_ALL',
  'TZ',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'REQUESTS_CA_BUNDLE',
  'CURL_CA_BUNDLE',
  'K6_CLOUD_TOKEN',
  'BASE_URL',
  'ENV',
  'VUS',
  'DURATION',
  'SYSTEMROOT', // Windows
  'COMSPEC',
];

/**
 * @param {Record<string, unknown>} customEnv
 * @returns {{ ok: true, normalized: Record<string, string> } | { ok: false, error: string }}
 */
export function validateCustomEnv(customEnv) {
  if (customEnv == null) {
    return { ok: true, normalized: {} };
  }
  if (typeof customEnv !== 'object' || Array.isArray(customEnv)) {
    return { ok: false, error: 'customEnv must be a plain object' };
  }
  const keys = Object.keys(customEnv);
  if (keys.length > MAX_CUSTOM_ENV_KEYS) {
    return { ok: false, error: `customEnv may have at most ${MAX_CUSTOM_ENV_KEYS} keys` };
  }
  /** @type {Record<string, string>} */
  const normalized = {};
  for (const key of keys) {
    if (!SAFE_KEY_PATTERN.test(key)) {
      return {
        ok: false,
        error: `customEnv key "${key}" is invalid. Keys must start with an uppercase letter and contain only A-Z, 0-9, and underscores (max 64 chars).`,
      };
    }
    if (
      BLOCKED_EXACT.has(key) ||
      BLOCKED_PREFIXES.some((p) => key.startsWith(p)) ||
      BLOCKED_PROXY_PREFIXES.some((p) => key.startsWith(p))
    ) {
      return { ok: false, error: `customEnv key "${key}" is not allowed.` };
    }
    const val = customEnv[key];
    if (typeof val !== 'string' && typeof val !== 'number') {
      return { ok: false, error: `customEnv value for "${key}" must be a string or number.` };
    }
    const str = String(val);
    if (str.length > MAX_CUSTOM_ENV_VALUE_CHARS) {
      return {
        ok: false,
        error: `customEnv value for "${key}" exceeds ${MAX_CUSTOM_ENV_VALUE_CHARS} characters`,
      };
    }
    if (URL_ENV_KEYS.has(key) || /^(https?|wss?):\/\//i.test(str)) {
      const urlCheck = assertTargetUrlAllowed(str);
      if (!urlCheck.ok) {
        return { ok: false, error: `customEnv ${key}: ${urlCheck.error}` };
      }
    }
    normalized[key] = str;
  }
  return { ok: true, normalized };
}

/**
 * Resolve effective BASE_URL for a run (customEnv overrides process.env) and enforce SSRF policy.
 * @param {{ customEnv?: Record<string, string> }} [options]
 * @returns {{ ok: true, baseUrl: string|null } | { ok: false, error: string }}
 */
export function assertRunBaseUrlAllowed(options = {}) {
  const fromCustom = options.customEnv?.BASE_URL;
  const fromEnv = process.env.BASE_URL;
  const baseUrl = (fromCustom || fromEnv || '').trim();
  if (!baseUrl) {
    return { ok: true, baseUrl: null };
  }
  const check = assertTargetUrlAllowed(baseUrl);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }
  return { ok: true, baseUrl };
}

/**
 * Build a minimal environment for spawning k6 (not a full process.env clone).
 * @param {Record<string, string>} [customEnv]
 * @param {NodeJS.ProcessEnv} [sourceEnv]
 */
export function buildMinimalSpawnEnv(customEnv = {}, sourceEnv = process.env) {
  /** @type {Record<string, string>} */
  const env = {};
  for (const key of PASSTHROUGH_KEYS) {
    if (sourceEnv[key] != null && sourceEnv[key] !== '') {
      env[key] = String(sourceEnv[key]);
    }
  }
  // Always force production-ish for child unless tests override via customEnv
  env.NODE_ENV = 'production';
  for (const [k, v] of Object.entries(customEnv || {})) {
    env[k] = String(v);
  }
  // Preserve K6_BIN path for LocalK6Executor / fake k6 in tests via parent lookup — not as child env.
  return env;
}

export {
  SAFE_KEY_PATTERN,
  MAX_CUSTOM_ENV_KEYS,
  MAX_CUSTOM_ENV_VALUE_CHARS,
  BLOCKED_EXACT,
  BLOCKED_PREFIXES,
};
