/**
 * @module tests/unit/workerRegistry
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { WorkerRegistry } from '../../server/worker/registry.js';

describe('WorkerRegistry', () => {
  it('registers, heartbeats, and lists healthy workers', () => {
    const reg = new WorkerRegistry();
    reg.register('w1', { maxVus: 20, meta: { zone: 'a' } });
    reg.heartbeat('w1', { busy: false });
    const healthy = reg.listHealthy(60_000);
    assert.equal(healthy.length, 1);
    assert.equal(healthy[0].maxVus, 20);
  });

  it('claimCapacity marks busy and respects maxVus', () => {
    const reg = new WorkerRegistry();
    reg.register('w1', { maxVus: 10 });
    assert.equal(reg.claimCapacity('w1', 10), true);
    assert.equal(reg.claimCapacity('w1', 1), false);
    reg.markBusy('w1', false);
    assert.equal(reg.claimCapacity('w1', 11), false);
  });

  it('removeStale drops old heartbeats', () => {
    const reg = new WorkerRegistry();
    reg.register('old', { maxVus: 1 });
    reg.workers.get('old').lastHeartbeatAt = Date.now() - 120_000;
    reg.register('fresh', { maxVus: 1 });
    reg.removeStale(30_000);
    assert.equal(reg.list().length, 1);
    assert.equal(reg.list()[0].workerId, 'fresh');
  });
});
