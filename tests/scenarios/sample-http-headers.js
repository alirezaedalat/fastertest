/**
 * Sample HTTP headers check — GET /headers against httpbingo.org (or BASE_URL).
 */

import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = String(__ENV.BASE_URL || 'https://httpbingo.org').replace(/\/$/, '');

export const options = {
  vus: Number(__ENV.VUS || 3),
  duration: __ENV.DURATION || '30s',
  thresholds: {
    http_req_failed: ['rate<0.1'],
    http_req_duration: ['p(95)<5000'],
  },
};

export default function () {
  const res = http.get(`${BASE_URL}/headers`, {
    headers: {
      Accept: 'application/json',
      'X-FasterTest': 'sample-headers',
      'User-Agent': 'fastertest/sample-http-headers',
    },
    tags: { name: 'sample_headers' },
    timeout: '10s',
  });

  check(res, {
    'status 200': (r) => r.status === 200,
    'echoes custom header': (r) => {
      try {
        const body = r.json();
        return Boolean(body?.headers?.['X-FasterTest'] || body?.headers?.['x-fastertest']);
      } catch {
        return false;
      }
    },
  });

  sleep(1);
}
