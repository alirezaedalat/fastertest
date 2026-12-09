/**
 * Redact secret-looking tokens from k6 stdout/stderr before WS/history.
 */

const SECRET_KEY =
  /(password|passwd|secret|token|api[_-]?key|authorization|bearer|jwt|credential)/i;

/** JWT-shaped or long hex/base64 blobs next to secret keywords */
const PATTERNS = [
  /(authorization\s*[:=]\s*)(\S+)/gi,
  /(bearer\s+)([A-Za-z0-9\-._~+/]+=*)/gi,
  /((?:password|passwd|secret|token|api[_-]?key|jwt)\s*[:=]\s*)([^\s"'&,;]+)/gi,
  /\b([A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,})\b/g,
];

/**
 * @param {string} text
 * @returns {string}
 */
export function redactSecrets(text) {
  if (!text || typeof text !== 'string') {
    return text;
  }
  let out = text;
  for (const re of PATTERNS) {
    out = out.replace(re, (match, p1, p2) => {
      if (p2 != null) {
        return `${p1}[REDACTED]`;
      }
      if (SECRET_KEY.test(match)) {
        return '[REDACTED]';
      }
      return '[REDACTED]';
    });
  }
  return out;
}
