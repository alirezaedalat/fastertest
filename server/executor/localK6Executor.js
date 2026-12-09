/**
 * Local k6 process executor (EventEmitter).
 * @module server/executor/localK6Executor
 */

import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_PROJECT_ROOT = join(__dirname, '../..');

const DEFAULT_KILL_AFTER_MS = 10_000;

/**
 * Spawn k6 (or `K6_BIN` — supports a Node `.mjs` fake for tests).
 * @param {string[]} k6Args
 * @param {NodeJS.ProcessEnv} spawnEnv
 * @param {string} [cwd]
 * @returns {import('child_process').ChildProcess}
 */
export function spawnK6(k6Args, spawnEnv, cwd = DEFAULT_PROJECT_ROOT) {
  const k6Bin = process.env.K6_BIN || 'k6';
  const nodeScript = k6Bin.endsWith('.mjs') || k6Bin.endsWith('.js');
  const env = spawnEnv ?? process.env;
  if (nodeScript) {
    return spawn(process.execPath, [k6Bin, ...k6Args], { cwd, env });
  }
  return spawn(k6Bin, k6Args, { cwd, env });
}

/**
 * @typedef {object} LocalStartOptions
 * @property {string[]} k6Args
 * @property {NodeJS.ProcessEnv} [spawnEnv]
 * @property {string} [cwd]
 * @property {string} [jobId]
 * @property {number} [killAfterMs]
 */

export class LocalK6Executor extends EventEmitter {
  constructor() {
    super();
    /** @type {Map<string, { process: import('child_process').ChildProcess, killTimer?: NodeJS.Timeout }>} */
    this.jobs = new Map();
  }

  /**
   * @param {LocalStartOptions} options
   * @returns {{ jobId: string, process: import('child_process').ChildProcess }}
   */
  start(options) {
    const jobId = options.jobId ?? `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (this.jobs.has(jobId)) {
      throw new Error(`job already running: ${jobId}`);
    }
    const killAfterMs = options.killAfterMs ?? DEFAULT_KILL_AFTER_MS;
    const proc = spawnK6(options.k6Args, options.spawnEnv, options.cwd);
    this.jobs.set(jobId, { process: proc, killAfterMs });

    proc.stdout?.on('data', (chunk) => {
      this.emit('stdout', jobId, chunk.toString());
    });
    proc.stderr?.on('data', (chunk) => {
      this.emit('stderr', jobId, chunk.toString());
    });
    proc.on('close', (code, signal) => {
      const entry = this.jobs.get(jobId);
      if (entry?.killTimer) {
        clearTimeout(entry.killTimer);
      }
      this.jobs.delete(jobId);
      this.emit('exit', jobId, { code, signal });
    });

    return { jobId, process: proc };
  }

  /**
   * @param {string} jobId
   * @param {NodeJS.Signals} [signal]
   */
  signal(jobId, signal = 'SIGTERM') {
    const entry = this.jobs.get(jobId);
    if (!entry) {
      return;
    }
    const { process: proc, killAfterMs } = entry;
    if (proc.killed || proc.exitCode !== null) {
      return;
    }
    proc.kill(signal);
    if (signal === 'SIGTERM' && killAfterMs > 0 && !entry.killTimer) {
      entry.killTimer = setTimeout(() => {
        if (proc.exitCode === null && !proc.killed) {
          proc.kill('SIGKILL');
        }
      }, killAfterMs);
    }
  }

  /** @param {string} jobId */
  stop(jobId) {
    this.signal(jobId, 'SIGTERM');
  }
}
