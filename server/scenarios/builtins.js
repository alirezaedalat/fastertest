/**
 * Built-in scenario catalog (files live under tests/scenarios/).
 */

export const BUILTIN_SCENARIOS = {
  'sample-http-get': {
    name: 'Sample: HTTP GET',
    file: 'sample-http-get.js',
    description: 'Demo GET against httpbingo.org (or BASE_URL) — replace with your own APIs',
    team: 'api',
    defaultVUs: 5,
    defaultDuration: '30s',
    steps: [{ method: 'GET', url: '/get', label: 'Sample GET' }],
  },
  'sample-http-post': {
    name: 'Sample: HTTP POST JSON',
    file: 'sample-http-post.js',
    description: 'Demo POST JSON against httpbingo.org (or BASE_URL)',
    team: 'api',
    defaultVUs: 5,
    defaultDuration: '30s',
    steps: [{ method: 'POST', url: '/post', label: 'Sample POST' }],
  },
  'sample-http-chain': {
    name: 'Sample: HTTP chain',
    file: 'sample-http-chain.js',
    description: 'Demo GET then POST chain against httpbingo.org (or BASE_URL)',
    team: 'api',
    defaultVUs: 3,
    defaultDuration: '30s',
    steps: [
      { method: 'GET', url: '/get', label: 'Chain GET' },
      { method: 'POST', url: '/post', label: 'Chain POST' },
    ],
  },
  'sample-http-headers': {
    name: 'Sample: HTTP headers',
    file: 'sample-http-headers.js',
    description: 'Demo GET with custom headers against httpbingo.org (or BASE_URL)',
    team: 'api',
    defaultVUs: 3,
    defaultDuration: '30s',
    steps: [{ method: 'GET', url: '/headers', label: 'Sample headers' }],
  },
  'sample-ws-echo': {
    name: 'Sample: WebSocket echo',
    file: 'sample-ws-echo.js',
    description: 'Demo WebSocket echo against wss://ws.postman-echo.com/raw (override WS_URL)',
    team: 'api',
    defaultVUs: 2,
    defaultDuration: '20s',
    mode: 'scenario',
    steps: [{ method: 'WS', url: 'wss://ws.postman-echo.com/raw', label: 'WS echo' }],
  },
  'sample-grpc-health': {
    name: 'Sample: gRPC health',
    file: 'sample-grpc-health.js',
    description:
      'gRPC Health Check (default 127.0.0.1:50051). Set GRPC_ADDR; lab localhost needs TARGET_ALLOW_PRIVATE=1 only if you also set URL-like envs.',
    team: 'api',
    defaultVUs: 2,
    defaultDuration: '20s',
    steps: [{ method: 'GRPC', url: 'grpc.health.v1.Health/Check', label: 'Health' }],
  },
  'sample-browser-title': {
    name: 'Sample: Browser title',
    file: 'sample-browser-title.js',
    description:
      'k6 browser (Chromium) title check against httpbingo.org — needs browser-capable k6 on the host',
    team: 'api',
    defaultVUs: 1,
    defaultDuration: '30s',
    steps: [{ method: 'BROWSER', url: '/', label: 'Open home' }],
  },
};
