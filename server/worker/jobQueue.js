/**
 * Distributed k6 job queue with optional file persistence.
 * @module server/worker/jobQueue
 */

import { EventEmitter } from 'events';
import { existsSync, mkdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { atomicWriteJSON } from '../utils/atomicWrite.js';

/**
 * @typedef {object} WorkerJob
 * @property {string} jobId
 * @property {string} runId
 * @property {string} workerId
 * @property {number} vus
 * @property {string[]} k6Args
 * @property {NodeJS.ProcessEnv} [spawnEnv]
 * @property {string} [cwd]
 * @property {'pending' | 'running' | 'completed' | 'cancelled'} status
 */

function defaultPersistPath() {
  const root = process.env.B2B_TEST_DATA_DIR
    ? process.env.B2B_TEST_DATA_DIR
    : join(dirname(fileURLToPath(import.meta.url)), '../../data');
  return join(root, 'worker-jobs.json');
}

export class JobQueue extends EventEmitter {
  /**
   * @param {{ persistPath?: string|null, persist?: boolean }} [opts]
   *   persist defaults true unless JOB_QUEUE_PERSIST=0
   */
  constructor(opts = {}) {
    super();
    /** @type {Map<string, WorkerJob>} */
    this.jobs = new Map();
    /** @type {string[]} */
    this.pendingOrder = [];
    const persistEnv = process.env.JOB_QUEUE_PERSIST;
    this.persistEnabled =
      opts.persist !== undefined
        ? Boolean(opts.persist)
        : persistEnv !== '0' && persistEnv !== 'false';
    this.persistPath =
      opts.persistPath === null
        ? null
        : opts.persistPath || (this.persistEnabled ? defaultPersistPath() : null);
    if (this.persistPath) {
      this._load();
    }
  }

  _load() {
    if (!this.persistPath || !existsSync(this.persistPath)) {
      return;
    }
    try {
      const raw = JSON.parse(readFileSync(this.persistPath, 'utf8'));
      const jobs = Array.isArray(raw?.jobs) ? raw.jobs : [];
      for (const job of jobs) {
        if (!job?.jobId) {
          continue;
        }
        // Running jobs from a prior process cannot be resumed safely — re-queue as pending
        if (job.status === 'running') {
          job.status = 'pending';
        }
        this.jobs.set(job.jobId, job);
        if (job.status === 'pending') {
          this.pendingOrder.push(job.jobId);
        }
      }
    } catch {
      /* corrupt — start empty */
    }
  }

  _save() {
    if (!this.persistPath) {
      return;
    }
    try {
      const dir = dirname(this.persistPath);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
      // Keep recent terminal jobs only to bound disk use
      const all = [...this.jobs.values()];
      const active = all.filter((j) => j.status === 'pending' || j.status === 'running');
      const done = all
        .filter((j) => j.status === 'completed' || j.status === 'cancelled')
        .slice(-200);
      atomicWriteJSON(this.persistPath, {
        jobs: [...active, ...done],
        updatedAt: new Date().toISOString(),
      });
    } catch {
      /* best-effort */
    }
  }

  /**
   * @param {Omit<WorkerJob, 'status'> & { status?: WorkerJob['status'] }} job
   */
  enqueue(job) {
    const record = {
      ...job,
      status: job.status ?? 'pending',
    };
    this.jobs.set(record.jobId, record);
    if (record.status === 'pending') {
      this.pendingOrder.push(record.jobId);
    }
    this._save();
    this.emit('enqueued', record);
    return record;
  }

  /**
   * @param {string} workerId
   * @returns {WorkerJob | null}
   */
  claimNext(workerId) {
    const idx = this.pendingOrder.findIndex((id) => {
      const j = this.jobs.get(id);
      return j && j.status === 'pending' && j.workerId === workerId;
    });
    if (idx < 0) {
      return null;
    }
    const [jobId] = this.pendingOrder.splice(idx, 1);
    const job = this.jobs.get(jobId);
    if (!job) {
      return null;
    }
    job.status = 'running';
    this._save();
    this.emit('claimed', job);
    return job;
  }

  /** @param {string} jobId */
  get(jobId) {
    return this.jobs.get(jobId) ?? null;
  }

  /**
   * @param {string} runId
   * @returns {WorkerJob[]}
   */
  getByRunId(runId) {
    return [...this.jobs.values()].filter((j) => j.runId === runId);
  }

  /**
   * @param {string} jobId
   * @param {'stdout' | 'stderr' | 'metricsChunk' | 'exit' | string} type
   * @param {unknown} data
   */
  recordEvent(jobId, type, data) {
    const job = this.jobs.get(jobId);
    if (!job) {
      return false;
    }
    const payload = { jobId, runId: job.runId, workerId: job.workerId, type, data };
    this.emit('jobEvent', payload);
    if (type === 'exit') {
      job.status = job.status === 'cancelled' ? 'cancelled' : 'completed';
      this._save();
      this.emit('jobCompleted', job);
    }
    return true;
  }

  /**
   * @param {string} runId
   * @returns {number}
   */
  cancelRun(runId) {
    let n = 0;
    for (const job of this.jobs.values()) {
      if (job.runId !== runId) {
        continue;
      }
      if (job.status === 'pending' || job.status === 'running') {
        job.status = 'cancelled';
        n += 1;
        this.pendingOrder = this.pendingOrder.filter((id) => id !== job.jobId);
        this.emit('cancelled', job);
      }
    }
    if (n) {
      this._save();
    }
    return n;
  }

  /** @param {string} jobId */
  markCancelled(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) {
      return false;
    }
    job.status = 'cancelled';
    this.pendingOrder = this.pendingOrder.filter((id) => id !== jobId);
    this._save();
    this.emit('cancelled', job);
    return true;
  }
}
