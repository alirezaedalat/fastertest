/**
 * Pure k6 script generation from cURL / chain request data.
 * @module server/scenarios/k6ScriptGenerator
 */

/**
 * Build a JS string expression that handles {{varName}} placeholders.
 * Returns a template literal if placeholders exist, otherwise a JSON string literal.
 */
export function buildStringExpr(str) {
  if (!str || !str.includes('{{')) {
    return JSON.stringify(str);
  }
  const escaped = str.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  const template = escaped.replace(/\{\{\s*(\w+)\s*\}\}/g, `\${vars['$1']}`);
  return `\`${template}\``;
}

/**
 * Generate a k6 script for multi-step (chained) requests.
 */
export function generateK6ChainScript(testName, steps, meta = {}) {
  const safeLabel = (raw) => JSON.stringify(String(raw || '').replace(/\*\//g, '*\\/'));

  const stepBlocks = steps
    .map((step, i) => {
      const n = i + 1;
      const labelRaw = step.label || `Step ${n}`;
      const labelJson = safeLabel(labelRaw);
      const checkKey = safeLabel(`${labelRaw} status 2xx`);

      const urlExpr = buildStringExpr(step.url);

      const headers = step.headers || {};
      const headerEntries = Object.entries(headers);
      let headersExpr;
      if (headerEntries.length === 0) {
        headersExpr = '{}';
      } else {
        const lines = headerEntries.map(
          ([k, v]) => `      ${JSON.stringify(k)}: ${buildStringExpr(v)}`
        );
        headersExpr = `{\n${lines.join(',\n')}\n    }`;
      }

      let bodyExpr = 'null';
      if (step.body) {
        bodyExpr = buildStringExpr(step.body);
      }

      const method = (step.method || 'GET').toUpperCase();
      let callLine;
      switch (method) {
        case 'GET':
          callLine = `  const res${n} = http.get(${urlExpr}, { headers: ${headersExpr}, tags: { name: ${labelJson} } });`;
          break;
        case 'DELETE':
          callLine = `  const res${n} = http.del(${urlExpr}, ${bodyExpr}, { headers: ${headersExpr}, tags: { name: ${labelJson} } });`;
          break;
        default:
          callLine = `  const res${n} = http.${method.toLowerCase()}(${urlExpr}, ${bodyExpr}, { headers: ${headersExpr}, tags: { name: ${labelJson} } });`;
      }

      const checkLine = `  check(res${n}, { [${checkKey}]: (r) => r.status >= 200 && r.status < 400 });`;

      let extractLine = '';
      if (step.extractVars && step.varName && step.varPath) {
        extractLine = `\n  vars[${JSON.stringify(step.varName)}] = res${n}.json(${JSON.stringify(step.varPath)});`;
      }

      let debugLine = '';
      if (meta.debugLog) {
        const stepTag = JSON.stringify(`Step ${n}: ${labelRaw}`);
        const methodJson = JSON.stringify(method);
        debugLine = `
  if (__VU === 1 && __ITER === 0) {
    console.log('[debug] ' + ${stepTag} + ' REQ ' + ${methodJson} + ' ' + ${urlExpr});
    if (${bodyExpr} != null) {
      console.log('[debug] ' + ${stepTag} + ' request body=' + String(${bodyExpr}).slice(0, 2000));
    }
    console.log('[debug] ' + ${stepTag} + ' RES status=' + res${n}.status + ' body=' + String(res${n}.body || '').slice(0, 2000));
  }`;
      }

      const commentLabel = labelRaw.replace(/\*\//g, '*\\/');
      return `\n  // Step ${n}: ${commentLabel}\n${callLine}\n${checkLine}${extractLine}${debugLine}`;
    })
    .join('\n');

  const commentName = String(meta.name || `Chain: ${testName}`).replace(/\*\//g, '*\\/');
  const commentDesc = String(meta.description || '').replace(/\*\//g, '*\\/');
  const stepList = steps
    .map((s, i) => `${i + 1}. ${String(s.label || `Step ${i + 1}`).replace(/\*\//g, '*\\/')}`)
    .join(', ');

  return `/**
 * Generated k6 multi-step load test
 * Steps: ${stepList}
 * @name: ${JSON.stringify(commentName)}
 * @description: ${JSON.stringify(commentDesc)}
 * @team: ${JSON.stringify(meta.team || '')}
 * @mode: "curl"
 * @vus: ${meta.vus || 10}
 * @duration: ${JSON.stringify(meta.duration || '5m')}
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const requestCounter = new Counter('custom_requests');
const errorRate = new Rate('custom_errors');
const requestDuration = new Trend('custom_request_duration');

export const options = {
  vus: __ENV.VUS ? parseInt(__ENV.VUS, 10) : 10,
  duration: __ENV.DURATION || '5m',
  thresholds: {
    http_req_duration: ['p(95)<2000', 'p(99)<5000'],
    http_req_failed: ['rate<0.05'],
    'custom_errors': ['rate<0.1'],
  },
  tags: {
    test_name: ${JSON.stringify(testName)},
    source: 'curl_chain_import',
  },
};

export default function () {
  const startTime = new Date().getTime();

  // Shared variable store — populated by extraction steps and used by subsequent steps
  const vars = {};
${stepBlocks}

  const duration = new Date().getTime() - startTime;
  requestCounter.add(1);
  requestDuration.add(duration);

  sleep(1);
}

export function handleSummary(data) {
  return {
    stdout: JSON.stringify(data, null, 2),
  };
}
`;
}

/**
 * Generate k6 test script from single-request data.
 */
export function generateK6Script(testName, request, meta = {}) {
  const { url, method, headers, body } = request;

  let parsedBody = null;
  if (body) {
    try {
      parsedBody = JSON.parse(body);
    } catch {
      parsedBody = body;
    }
  }

  const configJson = JSON.stringify(
    {
      url: url || '',
      method: (method || 'GET').toUpperCase(),
      headers: headers || {},
      body: parsedBody,
    },
    null,
    2
  );

  const commentName = String(meta.name || `cURL: ${testName}`).replace(/\*\//g, '*\\/');
  const commentDesc = String(meta.description || '').replace(/\*\//g, '*\\/');

  return `/**
 * Generated k6 load test
 * @name: ${JSON.stringify(commentName)}
 * @description: ${JSON.stringify(commentDesc)}
 * @team: ${JSON.stringify(meta.team || '')}
 * @mode: "curl"
 * @vus: ${meta.vus || 10}
 * @duration: ${JSON.stringify(meta.duration || '5m')}
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const requestCounter = new Counter('custom_requests');
const errorRate = new Rate('custom_errors');
const requestDuration = new Trend('custom_request_duration');

export const options = {
  vus: __ENV.VUS ? parseInt(__ENV.VUS, 10) : 10,
  duration: __ENV.DURATION || '5m',
  thresholds: {
    http_req_duration: ['p(95)<2000', 'p(99)<5000'],
    http_req_failed: ['rate<0.05'],
    'custom_errors': ['rate<0.1'],
  },
  tags: {
    test_name: ${JSON.stringify(testName)},
    source: 'curl_import',
  },
};

// All request data is serialised as JSON at generation time.
// No user-supplied strings are ever interpolated directly into JavaScript code.
const CONFIG = ${configJson};

export default function () {
  const startTime = new Date().getTime();

  const params = {
    headers: CONFIG.headers,
    tags: { name: CONFIG.url },
  };

  // Stringify object bodies; pass string/null bodies as-is
  const payload = (CONFIG.body !== null && CONFIG.body !== undefined)
    ? (typeof CONFIG.body === 'object' ? JSON.stringify(CONFIG.body) : String(CONFIG.body))
    : null;

  let response;
  switch (CONFIG.method) {
    case 'GET':
      response = http.get(CONFIG.url, params);
      break;
    case 'POST':
      response = http.post(CONFIG.url, payload, params);
      break;
    case 'PUT':
      response = http.put(CONFIG.url, payload, params);
      break;
    case 'PATCH':
      response = http.patch(CONFIG.url, payload, params);
      break;
    case 'DELETE':
      response = http.del(CONFIG.url, payload, params);
      break;
    default:
      response = http.get(CONFIG.url, params);
  }

  const duration = new Date().getTime() - startTime;
  requestCounter.add(1);
  requestDuration.add(duration);

  const checkResult = check(response, {
    'status is 2xx or 3xx': (r) => r.status >= 200 && r.status < 400,
    'response has body': (r) => r.body && r.body.length > 0,
    'response time < 5000ms': (r) => r.timings.duration < 5000,
  });

  if (!checkResult) {
    errorRate.add(1);
    console.error(\`Request failed: \${response.status} \${response.url}\`);
  } else {
    errorRate.add(0);
  }

  sleep(1);
}

export function handleSummary(data) {
  return {
    stdout: JSON.stringify(data, null, 2),
  };
}
`;
}
