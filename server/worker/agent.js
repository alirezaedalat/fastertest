#!/usr/bin/env node
/**
 * Distributed worker agent — heartbeats, polls jobs, runs k6 locally.
 * @module server/worker/agent
 */

import { hostname } from 'os';
import { randomUUID } from 'crypto';
import { LocalK6Executor } from '../executor/localK6Executor.js';

const HEARTBEAT_MS = 10_000;
const POLL_MS = 2_000;

function env(name, fallback) {
  const v = process.env[name];
  return v !== undefined && v !== '' ? v : fallback;
}

function requireEnv(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing required env: ${name}`);
    process.exit(1);
  }
  return v;
}

const CONTROL_PLANE_URL = requireEnv('CONTROL_PLANE_URL').replace(/\/$/, '');
const WORKER_TOKEN = requireEnv('WORKER_TOKEN');
const WORKER_ID = env('WORKER_ID', `${hostname()}-${randomUUID().slice(0, 8)}`);
const WORKER_MAX_VUS = Number(env('WORKER_MAX_VUS', '50'));

const headers = {
  Authorization: `Bearer ${WORKER_TOKEN}`,
  'Content-Type': 'application/json',
};

/** @type {LocalK6Executor} */
const executor = new LocalK6Executor();
/** @type {string | null} */
let activeJobId = null;

async function postJson(path, body) {
  const res = await fetch(`${CONTROL_PLANE_URL}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${path} failed: ${res.status} ${text}`);
  }
  if (res.status === 204) {
    return null;
  }
  return res.json();
}

async function getJson(path) {
  const res = await fetch(`${CONTROL_PLANE_URL}${path}`, { headers });
  if (res.status === 204) {
    return null;
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${path} failed: ${res.status} ${text}`);
  }
  return res.json();
}

async function heartbeat() {
  await postJson('/api/internal/workers/heartbeat', {
    workerId: WORKER_ID,
    maxVus: WORKER_MAX_VUS,
    busy: activeJobId !== null,
    meta: { hostname: hostname() },
  });
}

async function postEvent(jobId, type, data) {
  await postJson(`/api/internal/workers/jobs/${encodeURIComponent(jobId)}/events`, {
    type,
    data,
  });
}

async function runJob(job) {
  activeJobId = job.jobId;

  const onStdout = (jid, chunk) => {
    if (jid === job.jobId) {
      void postEvent(job.jobId, 'stdout', chunk).catch((e) => console.error(e));
    }
  };
  const onStderr = (jid, chunk) => {
    if (jid === job.jobId) {
      void postEvent(job.jobId, 'stderr', chunk).catch((e) => console.error(e));
    }
  };
  const onExit = async (jid, payload) => {
    if (jid !== job.jobId) {
      return;
    }
    executor.off('stdout', onStdout);
    executor.off('stderr', onStderr);
    executor.off('exit', onExit);
    try {
      await postEvent(job.jobId, 'exit', payload);
    } catch (e) {
      console.error(e);
    }
    activeJobId = null;
  };

  executor.on('stdout', onStdout);
  executor.on('stderr', onStderr);
  executor.on('exit', onExit);

  executor.start({
    jobId: job.jobId,
    k6Args: job.k6Args,
    spawnEnv: job.spawnEnv,
    cwd: job.cwd,
  });
}

async function pollJobs() {
  if (activeJobId) {
    return;
  }
  const data = await getJson(
    `/api/internal/workers/jobs/next?workerId=${encodeURIComponent(WORKER_ID)}`
  );
  if (!data?.job) {
    return;
  }
  await runJob(data.job);
}

async function main() {
  console.log(`Worker ${WORKER_ID} → ${CONTROL_PLANE_URL}`);
  await heartbeat();
  setInterval(() => {
    heartbeat().catch((e) => console.error('heartbeat failed', e));
  }, HEARTBEAT_MS);

  const loop = async () => {
    try {
      await pollJobs();
    } catch (e) {
      console.error('poll failed', e);
    }
    setTimeout(loop, POLL_MS);
  };
  void loop();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
