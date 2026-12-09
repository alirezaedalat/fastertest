/**
 * Shared executor contracts for local and distributed k6 runs.
 * @module server/executor/types
 */

/**
 * @typedef {object} SegmentSpec
 * @property {string} runId - Logical run id (parent job / test segment).
 * @property {number} totalVus - Total virtual users across all workers.
 * @property {string[]} k6Args - k6 CLI arguments (script path, duration, etc.).
 * @property {NodeJS.ProcessEnv} [spawnEnv] - Environment for child process.
 * @property {string} [cwd] - Working directory for k6.
 */

/**
 * @typedef {object} StartResult
 * @property {string} jobId - Primary job id (run id for distributed runs).
 * @property {import('child_process').ChildProcess} [process] - Present for local runs only.
 */

/**
 * @typedef {'stdout' | 'stderr' | 'metricsChunk' | 'exit'} RunExecutorEvent
 */

/**
 * @typedef {object} RunExecutorMetricsChunk
 * @property {string} [raw]
 * @property {object} [parsed]
 */

/**
 * @typedef {object} RunExecutorExitPayload
 * @property {number | null} code
 * @property {string | null} [signal]
 */

/**
 * RunExecutor — spawn or schedule a load segment and stream output.
 * Implementations extend `EventEmitter` and emit:
 * - `stdout` (string)
 * - `stderr` (string)
 * - `metricsChunk` (RunExecutorMetricsChunk)
 * - `exit` (RunExecutorExitPayload)
 *
 * @typedef {object} RunExecutor
 * @property {(segmentSpec: SegmentSpec) => StartResult | Promise<StartResult>} start
 * @property {(jobId: string) => void | Promise<void>} stop
 * @property {(jobId: string, signal: NodeJS.Signals) => void | Promise<void>} [signal]
 */

export {};
