import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

describe('instanceLock', () => {
  let dir;
  let prevDir;
  let prevAllow;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'lock-'));
    prevDir = process.env.B2B_TEST_DATA_DIR;
    prevAllow = process.env.ALLOW_MULTI_INSTANCE;
    process.env.B2B_TEST_DATA_DIR = dir;
    delete process.env.ALLOW_MULTI_INSTANCE;
  });

  after(() => {
    if (prevDir === undefined) {
      delete process.env.B2B_TEST_DATA_DIR;
    } else {
      process.env.B2B_TEST_DATA_DIR = prevDir;
    }
    if (prevAllow === undefined) {
      delete process.env.ALLOW_MULTI_INSTANCE;
    } else {
      process.env.ALLOW_MULTI_INSTANCE = prevAllow;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('acquires and releases a lock for this process', async () => {
    const stamp = Date.now();
    const { acquireControlPlaneLock, releaseControlPlaneLock } = await import(
      `../../server/instanceLock.js?t=${stamp}`
    );
    const first = acquireControlPlaneLock();
    assert.equal(first.ok, true);
    releaseControlPlaneLock();
  });
});
