/**
 * Distributed executor — job sharding without running k6.
 * @module tests/integration/distributedExecutor
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'events';
import { WorkerRegistry } from '../../server/worker/registry.js';
import { JobQueue } from '../../server/worker/jobQueue.js';
import { DistributedExecutor } from '../../server/executor/distributedExecutor.js';

/**
 * Fake local executor used to simulate worker completion paths in tests.
 */
class FakeExecutor extends EventEmitter {
  constructor() {
    super();
    /** @type {Array<{ jobId: string, k6Args: string[] }>} */
    this.started = [];
  }

  /**
   * @param {{ jobId: string, k6Args: string[] }} job
   */
  start(job) {
    this.started.push(job);
    Promise.resolve().then(() => {
      this.emit('exit', job.jobId, { code: 0, signal: null });
    });
    return { jobId: job.jobId };
  }

  /** @param {string} jobId */
  stop(jobId) {
    this.emit('exit', jobId, { code: null, signal: 'SIGTERM' });
  }
}

describe('DistributedExecutor', () => {
  it('throws when no healthy workers', () => {
    const registry = new WorkerRegistry();
    const jobQueue = new JobQueue();
    const exec = new DistributedExecutor({ registry, jobQueue });
    assert.throws(
      () =>
        exec.start({
          runId: 'r1',
          totalVus: 5,
          k6Args: ['run', 'tests/scenarios/sample-http-get.js'],
        }),
      /No healthy workers/
    );
  });

  it('splits VUs, enqueues jobs, and stop cancels the run', () => {
    const registry = new WorkerRegistry();
    registry.register('w-a', { maxVus: 50 });
    registry.register('w-b', { maxVus: 50 });
    registry.register('w-c', { maxVus: 50 });

    const jobQueue = new JobQueue();
    const exec = new DistributedExecutor({ registry, jobQueue });
    const fake = new FakeExecutor();

    const { jobId } = exec.start({
      runId: 'run-xyz',
      totalVus: 10,
      k6Args: ['run', '--vus', '10', '--duration', '1s', 'script.js'],
    });

    assert.equal(jobId, 'run-xyz');
    const jobs = jobQueue
      .getByRunId('run-xyz')
      .sort((a, b) => a.workerId.localeCompare(b.workerId));
    assert.equal(jobs.length, 3);
    assert.deepEqual(
      jobs.map((j) => j.vus),
      [4, 3, 3]
    );
    assert.equal(jobs[0].k6Args.includes('4'), true);

    for (const job of jobs) {
      const claimed = jobQueue.claimNext(job.workerId);
      assert.equal(claimed?.jobId, job.jobId);
      fake.start(claimed);
    }
    assert.equal(fake.started.length, 3);

    exec.stop('run-xyz');
    for (const job of jobQueue.getByRunId('run-xyz')) {
      assert.equal(job.status, 'cancelled');
    }
  });
});
