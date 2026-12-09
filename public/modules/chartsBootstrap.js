/**
 * Chart.js helpers shared by the dashboard (classic script).
 */
(function (global) {
  'use strict';

  function destroyChart(chart) {
    if (chart && typeof chart.destroy === 'function') {
      chart.destroy();
    }
  }

  function emptyLineDataset(label, color) {
    return {
      label,
      data: [],
      borderColor: color,
      backgroundColor: 'transparent',
      tension: 0.25,
      pointRadius: 0,
      borderWidth: 2,
    };
  }

  /**
   * Replay saved RPS / latency series into Chart.js instances.
   * @param {{ requests?: import('chart.js').Chart, responseTime?: import('chart.js').Chart }} chartInstances
   * @param {{ times?: string[], rps?: number[], avgResponseTime?: number[] }} series
   */
  function replayTimeSeries(chartInstances, series) {
    if (!series?.times?.length) {
      return;
    }
    const reqChart = chartInstances?.requests;
    const rtChart = chartInstances?.responseTime;
    if (reqChart?.data) {
      reqChart.data.labels = [];
      if (reqChart.data.datasets?.[0]) {
        reqChart.data.datasets[0].data = [];
      }
    }
    if (rtChart?.data) {
      rtChart.data.labels = [];
      if (rtChart.data.datasets?.[0]) {
        rtChart.data.datasets[0].data = [];
      }
    }
    for (let i = 0; i < series.times.length; i++) {
      if (reqChart?.data?.datasets?.[0]) {
        reqChart.data.labels.push(series.times[i]);
        reqChart.data.datasets[0].data.push(Number((series.rps[i] || 0).toFixed(2)));
      }
      if (rtChart?.data?.datasets?.[0]) {
        rtChart.data.labels.push(series.times[i]);
        rtChart.data.datasets[0].data.push(Math.round(series.avgResponseTime[i] || 0));
      }
    }
    reqChart?.update?.('none');
    rtChart?.update?.('none');
  }

  global.FasterTestCharts = {
    destroyChart,
    emptyLineDataset,
    replayTimeSeries,
  };
})(typeof window !== 'undefined' ? window : globalThis);
