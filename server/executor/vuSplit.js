/**
 * Split total VUs across workers (floor + remainder to first shards).
 * @module server/executor/vuSplit
 */

/**
 * @param {number} totalVus
 * @param {number} workerCount
 * @returns {number[]}
 */
export function splitVus(totalVus, workerCount) {
  if (!Number.isFinite(totalVus) || totalVus < 0) {
    throw new TypeError('totalVus must be a non-negative finite number');
  }
  const n = Math.trunc(workerCount);
  if (n < 1) {
    throw new TypeError('workerCount must be at least 1');
  }
  const total = Math.trunc(totalVus);
  const base = Math.floor(total / n);
  const remainder = total % n;
  const splits = [];
  for (let i = 0; i < n; i += 1) {
    splits.push(base + (i < remainder ? 1 : 0));
  }
  return splits;
}

/**
 * Return a copy of k6 argv with `--vus` set to `vus` (replaces existing flag).
 * @param {string[]} k6Args
 * @param {number} vus
 * @returns {string[]}
 */
export function withK6Vus(k6Args, vus) {
  const next = [...k6Args];
  const idx = next.findIndex((a) => a === '--vus' || a === '-u');
  if (idx >= 0 && idx + 1 < next.length) {
    next[idx + 1] = String(vus);
    return next;
  }
  return ['--vus', String(vus), ...next];
}
