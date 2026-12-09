/**
 * Persist pause/resume session so a single control-plane restart can recover it.
 */

import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { atomicWriteJSON } from './utils/atomicWrite.js';

function resumePath() {
  const root = process.env.B2B_TEST_DATA_DIR
    ? process.env.B2B_TEST_DATA_DIR
    : join(dirname(fileURLToPath(import.meta.url)), '../data');
  return join(root, 'resume-session.json');
}

export function loadResumeSession() {
  const file = resumePath();
  try {
    if (!existsSync(file)) {
      return null;
    }
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function saveResumeSession(session) {
  const file = resumePath();
  try {
    const dir = dirname(file);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    if (!session) {
      if (existsSync(file)) {
        unlinkSync(file);
      }
      return;
    }
    // Strip process handles / non-JSON
    const safe = JSON.parse(JSON.stringify(session));
    atomicWriteJSON(file, safe);
  } catch {
    /* best-effort */
  }
}

export function clearResumeSession() {
  saveResumeSession(null);
}
