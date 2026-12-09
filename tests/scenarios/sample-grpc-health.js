/**
 * Sample gRPC health check — optional demo against a local health service.
 *
 * Requires:
 *   - k6 with xk6-grpc (standard k6 builds include k6/net/grpc)
 *   - A reachable gRPC Health service (default: localhost:50051)
 *
 * Override:
 *   GRPC_ADDR=host:port
 *   GRPC_SERVICE=grpc.health.v1.Health
 *
 * For lab use against localhost, set TARGET_ALLOW_PRIVATE=1 on the control plane
 * (SSRF policy blocks private targets by default).
 */

import grpc from 'k6/net/grpc';
import { check, sleep } from 'k6';

const ADDR = String(__ENV.GRPC_ADDR || '127.0.0.1:50051');
const SERVICE = String(__ENV.GRPC_SERVICE || 'grpc.health.v1.Health');

const client = new grpc.Client();

export const options = {
  vus: Number(__ENV.VUS || 2),
  duration: __ENV.DURATION || '20s',
  thresholds: {
    checks: ['rate>0.5'],
  },
};

export default function () {
  // Connect once per VU
  if (!client._connected) {
    try {
      client.connect(ADDR, { plaintext: true, reflect: true });
      client._connected = true;
    } catch (_e) {
      check(null, { 'grpc connect': () => false });
      sleep(1);
      return;
    }
  }

  let ok = false;
  try {
    const res = client.invoke(`${SERVICE}/Check`, { service: '' });
    ok = res && (res.status === grpc.StatusOK || res.status === 0);
    check(res, { 'grpc health OK': () => ok });
  } catch {
    check(null, { 'grpc health OK': () => false });
  }
  sleep(1);
}

export function teardown() {
  try {
    client.close();
  } catch {
    /* ignore */
  }
}
