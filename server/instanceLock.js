/**
 * Ensure a single FasterTest control-plane process owns the data directory.
 * Prevents two UI servers from corrupting shared JSON / job queue state.
 */

import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { logger } from '../utils/logger.js';

function lockPath() {
  const root = process.env.B2B_TEST_DATA_DIR
    ? process.env.B2B_TEST_DATA_DIR
    : join(dirname(fileURLToPath(import.meta.url)), '../data');
  return join(root, 'control-plane.lock');
}

function pidAlive(pid) {
  if (!pid || !Number.isFinite(pid)) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * @returns {{ ok: true, path: string } | { ok: false, error: string, holderPid?: number }}
 */
export function acquireControlPlaneLock() {
  if (process.env.ALLOW_MULTI_INSTANCE === '1' || process.env.ALLOW_MULTI_INSTANCE === 'true') {
    return { ok: true, path: lockPath(), skipped: true };
  }
  const file = lockPath();
  const dir = dirname(file);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  if (existsSync(file)) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      const holder = Number(raw.pid);
      if (holder === process.pid) {
        return { ok: true, path: file };
      }
      if (pidAlive(holder)) {
        return {
          ok: false,
          error: `Another FasterTest control plane is already running (pid ${holder}). Stop it, or set ALLOW_MULTI_INSTANCE=1 only if you accept split-brain risk.`,
          holderPid: holder,
        };
      }
      unlinkSync(file);
    } catch {
      try {
        unlinkSync(file);
      } catch {
        /* ignore */
      }
    }
  }

  const payload = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
    host: process.env.HOSTNAME || undefined,
  };
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, { flag: 'wx' });
  return { ok: true, path: file };
}

export function releaseControlPlaneLock() {
  const file = lockPath();
  try {
    if (!existsSync(file)) {
      return;
    }
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (Number(raw.pid) === process.pid) {
      unlinkSync(file);
    }
  } catch (err) {
    logger.warn({ event: 'instance_lock_release_failed', err }, 'instance_lock_release_failed');
  }
}
