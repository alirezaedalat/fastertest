/**
 * In-memory worker registry for distributed execution.
 * @module server/worker/registry
 */

/**
 * @typedef {object} WorkerRecord
 * @property {string} workerId
 * @property {number} maxVus
 * @property {boolean} busy
 * @property {number} claimedVus
 * @property {number} lastHeartbeatAt
 * @property {Record<string, unknown>} [meta]
 */

export class WorkerRegistry {
  constructor() {
    /** @type {Map<string, WorkerRecord>} */
    this.workers = new Map();
  }

  /**
   * @param {string} workerId
   * @param {{ maxVus?: number, busy?: boolean, meta?: Record<string, unknown> }} info
   * @returns {WorkerRecord}
   */
  register(workerId, info = {}) {
    const existing = this.workers.get(workerId);
    const maxVus = info.maxVus ?? existing?.maxVus ?? 0;
    const record = {
      workerId,
      maxVus,
      busy: info.busy ?? existing?.busy ?? false,
      claimedVus: existing?.claimedVus ?? 0,
      lastHeartbeatAt: Date.now(),
      meta: info.meta ?? existing?.meta ?? {},
    };
    this.workers.set(workerId, record);
    return record;
  }

  /**
   * @param {string} workerId
   * @param {{ maxVus?: number, busy?: boolean, meta?: Record<string, unknown> }} [patch]
   */
  heartbeat(workerId, patch = {}) {
    return this.register(workerId, patch);
  }

  /**
   * @param {number} [maxAgeMs]
   * @returns {WorkerRecord[]}
   */
  listHealthy(maxAgeMs = 30_000) {
    this.removeStale(maxAgeMs);
    const cutoff = Date.now() - maxAgeMs;
    return [...this.workers.values()].filter((w) => w.lastHeartbeatAt >= cutoff);
  }

  /** @returns {WorkerRecord[]} */
  list() {
    return [...this.workers.values()];
  }

  /**
   * @param {string} workerId
   * @param {number} vus
   * @returns {boolean}
   */
  claimCapacity(workerId, vus) {
    const w = this.workers.get(workerId);
    if (!w || w.busy) {
      return false;
    }
    if (vus > w.maxVus) {
      return false;
    }
    w.busy = true;
    w.claimedVus = vus;
    return true;
  }

  /**
   * @param {string} workerId
   * @param {boolean} [busy]
   */
  markBusy(workerId, busy = true) {
    const w = this.workers.get(workerId);
    if (!w) {
      return;
    }
    w.busy = busy;
    if (!busy) {
      w.claimedVus = 0;
    }
  }

  /**
   * @param {number} [maxAgeMs]
   * @returns {number}
   */
  removeStale(maxAgeMs = 30_000) {
    const cutoff = Date.now() - maxAgeMs;
    let removed = 0;
    for (const [id, w] of this.workers) {
      if (w.lastHeartbeatAt < cutoff) {
        this.workers.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}
