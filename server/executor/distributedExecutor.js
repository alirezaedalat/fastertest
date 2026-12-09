/**
 * Control-plane executor: shards VUs across registered workers via JobQueue.
 * @module server/executor/distributedExecutor
 */

import { EventEmitter } from 'events';
import { splitVus, withK6Vus } from './vuSplit.js';

/**
 * @typedef {import('./types.js').SegmentSpec} SegmentSpec
 */

export class DistributedExecutor extends EventEmitter {
  /**
   * @param {{ registry: import('../worker/registry.js').WorkerRegistry, jobQueue: import('../worker/jobQueue.js').JobQueue }} deps
   */
  constructor({ registry, jobQueue }) {
    super();
    this.registry = registry;
    this.jobQueue = jobQueue;
    /** @type {Map<string, { jobIds: string[], workerIds: string[] }>} */
    this.activeRuns = new Map();

    this._onJobEvent = (payload) => {
      const run = this.activeRuns.get(payload.runId);
      if (!run) {
        return;
      }
      const { type, data, jobId } = payload;
      if (type === 'stdout') {
        this.emit('stdout', data, { jobId, runId: payload.runId, workerId: payload.workerId });
      } else if (type === 'stderr') {
        this.emit('stderr', data, { jobId, runId: payload.runId, workerId: payload.workerId });
      } else if (type === 'metricsChunk') {
        this.emit('metricsChunk', data, {
          jobId,
          runId: payload.runId,
          workerId: payload.workerId,
        });
      } else if (type === 'exit') {
        this.emit('exit', data, { jobId, runId: payload.runId, workerId: payload.workerId });
        if (this._allJobsSettled(payload.runId)) {
          this._releaseWorkers(payload.runId);
          this.activeRuns.delete(payload.runId);
        }
      }
    };

    this.jobQueue.on('jobEvent', this._onJobEvent);
  }

  /**
   * @param {SegmentSpec} segmentSpec
   * @returns {{ jobId: string }}
   */
  start(segmentSpec) {
    const workers = this.registry
      .listHealthy()
      .filter((w) => !w.busy && w.maxVus > 0)
      .sort((a, b) => a.workerId.localeCompare(b.workerId));

    if (workers.length === 0) {
      throw new Error(
        'No healthy workers available for distributed execution. Start worker agents and ensure WORKER_AUTH_TOKEN is set.'
      );
    }

    const { runId } = segmentSpec;
    const splits = splitVus(segmentSpec.totalVus, workers.length);
    const jobIds = [];
    const workerIds = [];

    for (let i = 0; i < workers.length; i += 1) {
      const worker = workers[i];
      const vus = splits[i];
      if (!this.registry.claimCapacity(worker.workerId, vus)) {
        throw new Error(`Failed to claim capacity on worker ${worker.workerId}`);
      }
      const jobId = `${runId}-${worker.workerId}`;
      jobIds.push(jobId);
      workerIds.push(worker.workerId);
      this.jobQueue.enqueue({
        jobId,
        runId,
        workerId: worker.workerId,
        vus,
        k6Args: withK6Vus(segmentSpec.k6Args, vus),
        spawnEnv: segmentSpec.spawnEnv,
        cwd: segmentSpec.cwd,
      });
    }

    this.activeRuns.set(runId, { jobIds, workerIds });
    return { jobId: runId };
  }

  /** @param {string} jobId - Run id from start(). */
  stop(jobId) {
    this.signal(jobId, 'SIGTERM');
  }

  /**
   * @param {string} jobId - Run id from start().
   * @param {NodeJS.Signals} _signal
   */
  signal(jobId, _signal = 'SIGTERM') {
    const run = this.activeRuns.get(jobId);
    if (!run) {
      this.jobQueue.cancelRun(jobId);
      return;
    }
    this.jobQueue.cancelRun(jobId);
    this._releaseWorkers(jobId);
    this.activeRuns.delete(jobId);
  }

  /** @param {string} runId */
  _allJobsSettled(runId) {
    const jobs = this.jobQueue.getByRunId(runId);
    if (jobs.length === 0) {
      return true;
    }
    return jobs.every((j) => j.status === 'completed' || j.status === 'cancelled');
  }

  /** @param {string} runId */
  _releaseWorkers(runId) {
    const run = this.activeRuns.get(runId);
    if (!run) {
      return;
    }
    for (const workerId of run.workerIds) {
      this.registry.markBusy(workerId, false);
    }
  }
}
