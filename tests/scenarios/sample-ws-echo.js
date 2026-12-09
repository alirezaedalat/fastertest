/**
 * Sample WebSocket echo — connects to Postman echo (override with WS_URL).
 *
 * Requires k6 with WebSocket support (standard builds include k6/ws).
 */

import ws from 'k6/ws';
import { check, sleep } from 'k6';

const WS_URL = String(__ENV.WS_URL || 'wss://ws.postman-echo.com/raw');

export const options = {
  vus: Number(__ENV.VUS || 2),
  duration: __ENV.DURATION || '20s',
  thresholds: {
    checks: ['rate>0.8'],
  },
};

export default function () {
  const payload = `fastertest-${__VU}-${Date.now()}`;
  let echoed = false;

  const res = ws.connect(WS_URL, {}, (socket) => {
    socket.on('open', () => {
      socket.send(payload);
    });
    socket.on('message', (data) => {
      if (String(data) === payload) {
        echoed = true;
      }
      socket.close();
    });
    socket.on('error', () => {
      socket.close();
    });
    socket.setTimeout(() => {
      socket.close();
    }, 5000);
  });

  check(res, { 'ws status 101': (r) => r && r.status === 101 });
  check(null, { 'echo received': () => echoed });
  sleep(1);
}
