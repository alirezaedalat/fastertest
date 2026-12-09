/**
 * Sample HTTP POST JSON — demo against httpbingo.org (or BASE_URL).
 */

import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = String(__ENV.BASE_URL || 'https://httpbingo.org').replace(/\/$/, '');

export const options = {
  vus: Number(__ENV.VUS || 5),
  duration: __ENV.DURATION || '30s',
  thresholds: {
    http_req_failed: ['rate<0.1'],
    http_req_duration: ['p(95)<5000'],
    checks: ['rate>0.9'],
  },
};

export default function () {
  const payload = JSON.stringify({
    source: 'fastertest',
    ts: Date.now(),
  });
  const res = http.post(`${BASE_URL}/post`, payload, {
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'fastertest/sample-http-post',
    },
    tags: { name: 'sample_post' },
    timeout: '10s',
  });

  check(res, {
    'status is 200': (r) => r.status === 200,
    'json echoed': (r) => {
      try {
        const body = r.json();
        return body && body.json && body.json.source === 'fastertest';
      } catch {
        return false;
      }
    },
  });

  sleep(1);
}
