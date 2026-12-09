/**
 * Chart.js instances stored outside Vue reactivity.
 */
(function (global) {
  'use strict';
  if (!global.ftChartInstances) {
    global.ftChartInstances = {
      requests: null,
      responseTime: null,
      distribution: null,
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
