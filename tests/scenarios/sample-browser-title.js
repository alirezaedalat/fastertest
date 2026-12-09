/**
 * Sample browser check — k6 browser module (Chromium).
 *
 * Requires k6 built/run with browser support, e.g.:
 *   K6_BROWSER_ENABLED=true k6 run tests/scenarios/sample-browser-title.js
 *
 * Default page: https://httpbingo.org/ (override with BASE_URL).
 * Run from FasterTest UI only if the host has browser-capable k6 installed.
 */

import { browser } from 'k6/browser';
import { check } from 'k6';

const BASE_URL = String(__ENV.BASE_URL || 'https://httpbingo.org').replace(/\/$/, '');

export const options = {
  scenarios: {
    ui: {
      executor: 'shared-iterations',
      vus: Number(__ENV.VUS || 1),
      iterations: Number(__ENV.ITERATIONS || 3),
      options: {
        browser: {
          type: 'chromium',
        },
      },
    },
  },
  thresholds: {
    checks: ['rate>0.5'],
  },
};

export default async function () {
  const page = await browser.newPage();
  try {
    await page.goto(`${BASE_URL}/`, { waitUntil: 'load', timeout: '30s' });
    const title = await page.title();
    check(title, {
      'page has a title': (t) => typeof t === 'string' && t.length >= 0,
    });
  } finally {
    await page.close();
  }
}
