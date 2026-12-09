/**
 * Pending distributed k6 jobs (control plane).
 * @module server/worker/jobQueue
 */

import { EventEmitter } from 'events';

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

export class JobQueue extends EventEmitter {
  constructor() {
    super();
    /** @type {Map<string, WorkerJob>} */
    this.jobs = new Map();
    /** @type {string[]} */
    this.pendingOrder = [];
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
    this.emit('cancelled', job);
    return true;
  }
}
