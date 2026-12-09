/**
 * File-backed test run history.
 */

import { existsSync, mkdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { atomicWriteJSON } from './utils/atomicWrite.js';
import { logger } from '../utils/logger.js';

function historyFilePath() {
  const root = process.env.B2B_TEST_DATA_DIR
    ? process.env.B2B_TEST_DATA_DIR
    : join(dirname(fileURLToPath(import.meta.url)), '../data');
  return join(root, 'test-history.json');
}

export function loadHistoryFromDisk() {
  const file = historyFilePath();
  try {
    if (existsSync(file)) {
      return JSON.parse(readFileSync(file, 'utf8'));
    }
  } catch {
    /* corrupt or missing */
  }
  return [];
}

export function saveHistoryToDisk(history) {
  const file = historyFilePath();
  try {
    const dir = dirname(file);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    atomicWriteJSON(file, history);
  } catch (e) {
    logger.error({ err: e, event: 'history_persist_failed' }, 'history_persist_failed');
  }
}
