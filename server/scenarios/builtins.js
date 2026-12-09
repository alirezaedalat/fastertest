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
};
