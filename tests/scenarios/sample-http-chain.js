/**
 * Sample multi-step HTTP chain — GET then POST against httpbingo.org (or BASE_URL).
 */

import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = String(__ENV.BASE_URL || 'https://httpbingo.org').replace(/\/$/, '');

export const options = {
  vus: Number(__ENV.VUS || 3),
  duration: __ENV.DURATION || '30s',
  thresholds: {
    http_req_failed: ['rate<0.15'],
    http_req_duration: ['p(95)<5000'],
  },
};

export default function () {
  const getRes = http.get(`${BASE_URL}/get`, {
    headers: { Accept: 'application/json', 'User-Agent': 'fastertest/sample-http-chain' },
    tags: { name: 'chain_get' },
    timeout: '10s',
  });
  check(getRes, { 'get 200': (r) => r.status === 200 });

  const postRes = http.post(
    `${BASE_URL}/post`,
    JSON.stringify({ from: 'chain', status: getRes.status }),
    {
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'fastertest/sample-http-chain',
      },
      tags: { name: 'chain_post' },
      timeout: '10s',
    }
  );
  check(postRes, { 'post 200': (r) => r.status === 200 });

  sleep(1);
}
