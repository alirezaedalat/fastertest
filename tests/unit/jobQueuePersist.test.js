import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { JobQueue } from '../../server/worker/jobQueue.js';

describe('JobQueue persistence', () => {
  it('reloads pending jobs from disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jq-'));
    const path = join(dir, 'jobs.json');
    try {
      const q1 = new JobQueue({ persistPath: path });
      q1.enqueue({
        jobId: 'j1',
        runId: 'r1',
        workerId: 'w1',
        vus: 5,
        k6Args: ['run', 'x.js'],
      });
      const q2 = new JobQueue({ persistPath: path });
      assert.equal(q2.get('j1')?.status, 'pending');
      assert.equal(q2.claimNext('w1')?.jobId, 'j1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
