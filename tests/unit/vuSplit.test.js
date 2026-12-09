/**
 * @module tests/unit/vuSplit
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { splitVus, withK6Vus } from '../../server/executor/vuSplit.js';

describe('vuSplit', () => {
  describe('splitVus', () => {
    it('splits with floor and remainder to first shards', () => {
      assert.deepEqual(splitVus(10, 3), [4, 3, 3]);
      assert.deepEqual(splitVus(5, 3), [2, 2, 1]);
      assert.deepEqual(splitVus(0, 2), [0, 0]);
    });

    it('rejects invalid input', () => {
      assert.throws(() => splitVus(-1, 2), TypeError);
      assert.throws(() => splitVus(5, 0), TypeError);
    });
  });

  describe('withK6Vus', () => {
    it('replaces existing --vus', () => {
      const args = withK6Vus(['run', '--vus', '99', 'script.js'], 7);
      assert.deepEqual(args, ['run', '--vus', '7', 'script.js']);
    });

    it('prepends --vus when missing', () => {
      assert.deepEqual(withK6Vus(['run', 's.js'], 3), ['--vus', '3', 'run', 's.js']);
    });
  });
});
