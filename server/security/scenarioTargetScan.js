/**
 * Scan a k6 scenario source file for http(s) literals and enforce target policy.
 */

import { readFileSync, existsSync } from 'fs';
import { assertUrlsInTextAllowed } from './targetPolicy.js';

/**
 * @param {string} filePath
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function assertScenarioFileTargetsAllowed(filePath) {
  if (!filePath || !existsSync(filePath)) {
    return { ok: true };
  }
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch {
    return { ok: false, error: 'Unable to read scenario file for target policy check' };
  }
  // Skip template/dynamic parts that are clearly not absolute URLs
  return assertUrlsInTextAllowed(text);
}
