/**
 * FasterTest dashboard — dashboard charts (Vue methods mixin, classic script).
 */
(function (global) {
  'use strict';

  const methods = {
    // Replay a saved per-second time-series into the live charts (delegates to FasterTestCharts when present).
    replayChartSeries(series) {
      const chartsApi = typeof window !== 'undefined' ? window.FasterTestCharts : null;
      if (chartsApi?.replayTimeSeries) {
        chartsApi.replayTimeSeries(window.ftChartInstances, series);
        return;
      }
      if (!window.ftChartInstances.requests || !window.ftChartInstances.responseTime) {
        return;
      }
      if (!series || !series.times || series.times.length === 0) {
        return;
      }
      const reqChart = window.ftChartInstances.requests;
      const rtChart = window.ftChartInstances.responseTime;
      reqChart.data.labels = [];
      reqChart.data.datasets[0].data = [];
      rtChart.data.labels = [];
      rtChart.data.datasets[0].data = [];
      for (let i = 0; i < series.times.length; i++) {
        reqChart.data.labels.push(series.times[i]);
        reqChart.data.datasets[0].data.push(Number((series.rps[i] || 0).toFixed(2)));
        rtChart.data.labels.push(series.times[i]);
        rtChart.data.datasets[0].data.push(Math.round(series.avgResponseTime[i] || 0));
      }
      reqChart.update('none');
      rtChart.update('none');
    },

    /** Tear down Chart.js instances only (keeps requestStats / failureDetails intact). */
    destroyChartJsInstances() {
      const chartsApiDestroy = typeof window !== 'undefined' ? window.FasterTestCharts : null;
      if (chartsApiDestroy?.destroyChart) {
        chartsApiDestroy.destroyChart(window.ftChartInstances.requests);
        chartsApiDestroy.destroyChart(window.ftChartInstances.responseTime);
        chartsApiDestroy.destroyChart(window.ftChartInstances.distribution);
        window.ftChartInstances.requests = null;
        window.ftChartInstances.responseTime = null;
        window.ftChartInstances.distribution = null;
        return;
      }
      if (window.ftChartInstances.requests) {
        try {
          if (window.ftChartInstances.requests.destroy) {
            window.ftChartInstances.requests.destroy();
          }
        } catch (e) {
          console.warn('Error destroying requests chart:', e);
        }
        window.ftChartInstances.requests = null;
        this.charts.requests = null;
      }
      if (window.ftChartInstances.responseTime) {
        try {
          if (window.ftChartInstances.responseTime.destroy) {
            window.ftChartInstances.responseTime.destroy();
          }
        } catch (e) {
          console.warn('Error destroying response time chart:', e);
        }
        window.ftChartInstances.responseTime = null;
        this.charts.responseTime = null;
      }
      if (window.ftChartInstances.distribution) {
        try {
          if (window.ftChartInstances.distribution.destroy) {
            window.ftChartInstances.distribution.destroy();
          }
        } catch (e) {
          console.warn('Error destroying distribution chart:', e);
        }
        window.ftChartInstances.distribution = null;
        this.charts.distribution = null;
      }
    },

    /**
     * After leaving cURL (or any path where the dashboard was display:none), canvases had
     * no layout so charts never initialised. Rebuild charts and reload saved series.
     */
    scheduleSyncDashboardCharts() {
      if (this._syncDashChartsTimer) {
        clearTimeout(this._syncDashChartsTimer);
      }
      this._syncDashChartsTimer = setTimeout(() => {
        this._syncDashChartsTimer = null;
        this.syncDashboardChartsFromVisibleLayout();
      }, 80);
    },

    syncDashboardChartsFromVisibleLayout() {
      if (this.activeTab !== 'dashboard') {
        return;
      }
      if (!this.isRunning && !this.testCompleted) {
        return;
      }
      let retries = 0;
      const tick = () => {
        if (this.activeTab !== 'dashboard') {
          return;
        }
        const r = document.getElementById('requestsChart');
        const t = document.getElementById('responseTimeChart');
        const d = document.getElementById('distributionChart');
        if (!r || !t || !d) {
          if (retries++ < 40) {
            requestAnimationFrame(tick);
          }
          return;
        }
        const rect = r.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) {
          if (retries++ < 50) {
            requestAnimationFrame(tick);
            return;
          }
        }
        this.destroyChartJsInstances();
        this.chartsInitializing = false;
        this.initializeCharts();
        if (this.currentTestId && this.testCompleted) {
          void this.autoLoadLastMetrics(this.currentTestId);
        }
      };
      requestAnimationFrame(tick);
    },

    resetCharts() {
      // Safely reset charts only if they exist
      try {
        if (this.charts.requests && this.charts.requests.data) {
          this.charts.requests.data.labels = [];
          this.charts.requests.data.datasets[0].data = [];
          this.charts.requests.update('none');
        }

        if (this.charts.responseTime && this.charts.responseTime.data) {
          this.charts.responseTime.data.labels = [];
          this.charts.responseTime.data.datasets[0].data = [];
          this.charts.responseTime.update('none');
        }

        if (this.charts.distribution && this.charts.distribution.data) {
          this.charts.distribution.data.datasets[0].data = [0, 0, 0, 0, 0, 0];
          this.charts.distribution.update('none');
        }
      } catch (error) {
        console.warn('Error resetting charts:', error);
        // If charts don't exist or are being destroyed, that's okay
      }

      this.requestStats = [];
      this.failureDetails = {};
    },

    /** Theme tokens for Chart.js (synced with dark-mode UI). */
    _chartTheme() {
      const dark = this.isDarkMode;
      return {
        grid: dark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)',
        tick: dark ? '#cbd5e1' : '#475569',
        tickMuted: dark ? '#94a3b8' : '#64748b',
        tooltipBg: dark ? 'rgba(15, 23, 42, 0.96)' : 'rgba(255, 255, 255, 0.97)',
        tooltipBorder: dark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(15, 23, 42, 0.12)',
        tooltipTitle: dark ? '#f1f5f9' : '#0f172a',
        tooltipBody: dark ? '#e2e8f0' : '#334155',
        font: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
      };
    },

    /** Scriptable vertical gradient fill for line charts (adapts to chart area height). */
    _lineGradientFill(r, g, b) {
      return (context) => {
        const { chart } = context;
        const { ctx, chartArea } = chart;
        if (!chartArea) {
          return `rgba(${r}, ${g}, ${b}, 0.14)`;
        }
        const gFill = ctx.createLinearGradient(0, chartArea.bottom, 0, chartArea.top);
        gFill.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.02)`);
        gFill.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, 0.12)`);
        gFill.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0.3)`);
        return gFill;
      };
    },

    _sharedLineChartPlugins(kind) {
      const t = this._chartTheme();
      return {
        legend: { display: false },
        tooltip: {
          enabled: true,
          mode: 'index',
          intersect: false,
          position: 'nearest',
          backgroundColor: t.tooltipBg,
          titleColor: t.tooltipTitle,
          bodyColor: t.tooltipBody,
          borderColor: t.tooltipBorder,
          borderWidth: 1,
          padding: 12,
          cornerRadius: 8,
          caretSize: 6,
          displayColors: true,
          boxPadding: 4,
          titleFont: { size: 11, weight: '600', family: t.font },
          bodyFont: { size: 12, family: t.font },
          callbacks: {
            title: (items) => (items[0] ? String(items[0].label) : ''),
            label: (ctx) => {
              const v = ctx.parsed.y;
              if (v == null || Number.isNaN(v)) {
                return '';
              }
              if (kind === 'rps') {
                return ` ${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })} req/s`;
              }
              return ` ${Math.round(v)} ms avg`;
            },
          },
        },
      };
    },

    _sharedLineChartScales(kind) {
      const t = this._chartTheme();
      const yGrace = kind === 'rps' ? '14%' : '12%';
      return {
        x: {
          grid: {
            display: true,
            color: t.grid,
            drawBorder: false,
            tickLength: 0,
            borderDash: [4, 4],
          },
          ticks: {
            color: t.tickMuted,
            maxRotation: 0,
            minRotation: 0,
            autoSkip: true,
            maxTicksLimit: 12,
            font: { size: 10, family: t.font },
          },
          border: { display: false },
        },
        y: {
          beginAtZero: true,
          grace: yGrace,
          suggestedMin: 0,
          grid: {
            color: t.grid,
            drawBorder: false,
            lineWidth: 1,
          },
          ticks: {
            color: t.tickMuted,
            maxTicksLimit: 7,
            font: { size: 10, family: t.font },
            callback: (v) => {
              if (kind === 'rps') {
                const n = Number(v);
                if (n >= 1000) {
                  return `${(n / 1000).toFixed(1)}k`;
                }
                return Number.isInteger(n) ? String(n) : n.toFixed(2);
              }
              return `${Math.round(Number(v))}`;
            },
          },
          border: { display: false },
        },
      };
    },

    /** Re-apply grid/tick/tooltip colors after dark-mode toggle without losing series data. */
    applyDashboardChartTheme() {
      if (typeof Chart === 'undefined') {
        return;
      }
      const t = this._chartTheme();
      const patch = (chart, _kind) => {
        if (!chart?.options?.scales) {
          return;
        }
        const s = chart.options.scales;
        ['x', 'y'].forEach((axis) => {
          if (!s[axis]) {
            return;
          }
          if (s[axis].grid) {
            s[axis].grid.color = t.grid;
          }
          if (s[axis].ticks) {
            s[axis].ticks.color = t.tickMuted;
          }
          if (s[axis].title) {
            s[axis].title.color = t.tickMuted;
          }
        });
        const tip = chart.options.plugins?.tooltip;
        if (tip) {
          tip.backgroundColor = t.tooltipBg;
          tip.titleColor = t.tooltipTitle;
          tip.bodyColor = t.tooltipBody;
          tip.borderColor = t.tooltipBorder;
          if (tip.titleFont) {
            tip.titleFont.family = t.font;
          }
          if (tip.bodyFont) {
            tip.bodyFont.family = t.font;
          }
        }
        chart.update('none');
      };
      patch(window.ftChartInstances.requests, 'rps');
      patch(window.ftChartInstances.responseTime, 'rt');
      const d = window.ftChartInstances.distribution;
      if (d?.options?.scales) {
        const s = d.options.scales;
        const t = this._chartTheme();
        if (s.x?.ticks) {
          s.x.ticks.color = t.tickMuted;
        }
        if (s.y?.grid) {
          s.y.grid.color = t.grid;
        }
        if (s.y?.ticks) {
          s.y.ticks.color = t.tickMuted;
        }
        const tip = d.options.plugins?.tooltip;
        if (tip) {
          tip.backgroundColor = t.tooltipBg;
          tip.titleColor = t.tooltipTitle;
          tip.bodyColor = t.tooltipBody;
          tip.borderColor = t.tooltipBorder;
        }
        d.update('none');
      }
    },

    // Charts
    initializeCharts() {
      // Prevent multiple initializations
      if (this.chartsInitializing) {
        return;
      }
      this.chartsInitializing = true;
      // Bump generation so any older retry loop will self-abort when it next runs
      const myGeneration = ++this.chartsGeneration;

      let retryCount = 0;
      let layoutRetryCount = 0;
      const maxRetries = 30; // Maximum 3 seconds (30 * 100ms)
      const maxLayoutRetries = 60;

      // Wait for DOM to be ready and Chart.js to load
      const initChart = () => {
        // A newer initializeCharts() was called — stop this stale loop
        if (myGeneration !== this.chartsGeneration) {
          return;
        }
        if (typeof Chart === 'undefined') {
          if (retryCount < maxRetries) {
            retryCount++;
            setTimeout(initChart, 100);
          } else {
            console.error('Chart.js failed to load after', maxRetries, 'attempts');
            this.chartsInitializing = false;
          }
          return;
        }

        // Check if chart canvas elements exist
        const requestsCanvas = document.getElementById('requestsChart');
        const responseCanvas = document.getElementById('responseTimeChart');
        const distCanvas = document.getElementById('distributionChart');

        if (!requestsCanvas || !responseCanvas || !distCanvas) {
          if (retryCount < maxRetries) {
            retryCount++;
            this.chartsInitializing = false;
            setTimeout(initChart, 100);
          } else {
            this.chartsInitializing = false;
          }
          return;
        }

        // Dashboard uses v-show — hidden panes have 0×0 layout; wait until measurable.
        const layoutRect = requestsCanvas.getBoundingClientRect();
        if (layoutRect.width < 2 || layoutRect.height < 2) {
          if (layoutRetryCount < maxLayoutRetries) {
            layoutRetryCount++;
            this.chartsInitializing = false;
            setTimeout(initChart, 100);
          } else {
            this.chartsInitializing = false;
          }
          return;
        }

        this.destroyChartJsInstances();

        // Requests per Second Chart
        const requestsCtx = requestsCanvas;
        if (requestsCtx && requestsCtx.getContext && typeof Chart !== 'undefined') {
          try {
            // Verify canvas context exists
            const ctx = requestsCtx.getContext('2d');
            if (!ctx) {
              this.chartsInitializing = false;
              return;
            }
            // Ensure canvas has proper dimensions
            const rect = requestsCtx.getBoundingClientRect();
            if (
              requestsCtx.width === 0 ||
              requestsCtx.height === 0 ||
              rect.width === 0 ||
              rect.height === 0
            ) {
              requestsCtx.width = rect.width || 400;
              requestsCtx.height = rect.height || 200;
            }
            // Create chart with plain data (not reactive)
            try {
              const chartInstance = new Chart(requestsCtx, {
                type: 'line',
                data: {
                  labels: [],
                  datasets: [
                    {
                      label: 'Throughput',
                      data: [],
                      borderColor: '#3b82f6',
                      backgroundColor: this._lineGradientFill(59, 130, 246),
                      borderWidth: 2.5,
                      tension: 0.35,
                      fill: true,
                      spanGaps: true,
                      pointBackgroundColor: '#60a5fa',
                      pointBorderColor: '#1e40af',
                      pointBorderWidth: 1,
                      pointRadius: 2,
                      pointHoverRadius: 7,
                      pointHitRadius: 12,
                    },
                  ],
                },
                options: {
                  responsive: true,
                  maintainAspectRatio: false,
                  resizeDelay: 0,
                  layout: { padding: { top: 6, right: 4, bottom: 0, left: 2 } },
                  interaction: { mode: 'index', intersect: false, axis: 'x' },
                  hover: { mode: 'index', intersect: false },
                  plugins: this._sharedLineChartPlugins('rps'),
                  scales: this._sharedLineChartScales('rps'),
                  animation: { duration: 0 },
                },
              });
              // Store chart outside Vue reactivity
              window.ftChartInstances.requests = chartInstance;
              this.charts.requests = chartInstance; // Keep reference for checks
            } catch (error) {
              console.error('Error initializing requests chart:', error);
              this.chartsInitializing = false;
              // Retry after a delay
              setTimeout(() => {
                if (!this.chartsInitializing) {
                  this.initializeCharts();
                }
              }, 500);
              return;
            }
          } catch (error) {
            console.error('Error setting up requests chart:', error);
            this.chartsInitializing = false;
          }
        }

        // Response Time Chart
        const responseCtx = responseCanvas;
        if (responseCtx && responseCtx.getContext && typeof Chart !== 'undefined') {
          try {
            // Verify canvas context exists
            const ctx = responseCtx.getContext('2d');
            if (!ctx) {
              this.chartsInitializing = false;
              return;
            }
            // Ensure canvas has proper dimensions
            const rect = responseCtx.getBoundingClientRect();
            if (
              responseCtx.width === 0 ||
              responseCtx.height === 0 ||
              rect.width === 0 ||
              rect.height === 0
            ) {
              responseCtx.width = rect.width || 400;
              responseCtx.height = rect.height || 200;
            }
            // Create chart with plain data (not reactive)
            try {
              const chartInstance = new Chart(responseCtx, {
                type: 'line',
                data: {
                  labels: [],
                  datasets: [
                    {
                      label: 'Avg response time',
                      data: [],
                      borderColor: '#22c55e',
                      backgroundColor: this._lineGradientFill(34, 197, 94),
                      borderWidth: 2.5,
                      tension: 0.35,
                      fill: true,
                      spanGaps: true,
                      pointBackgroundColor: '#4ade80',
                      pointBorderColor: '#15803d',
                      pointBorderWidth: 1,
                      pointRadius: 2,
                      pointHoverRadius: 7,
                      pointHitRadius: 12,
                    },
                  ],
                },
                options: {
                  responsive: true,
                  maintainAspectRatio: false,
                  resizeDelay: 0,
                  layout: { padding: { top: 6, right: 4, bottom: 0, left: 2 } },
                  interaction: { mode: 'index', intersect: false, axis: 'x' },
                  hover: { mode: 'index', intersect: false },
                  plugins: this._sharedLineChartPlugins('rt'),
                  scales: this._sharedLineChartScales('rt'),
                  animation: { duration: 0 },
                },
              });
              // Store chart outside Vue reactivity
              window.ftChartInstances.responseTime = chartInstance;
              this.charts.responseTime = chartInstance; // Keep reference for checks
            } catch (error) {
              console.error('Error initializing response time chart:', error);
              this.chartsInitializing = false;
              return;
            }
          } catch (error) {
            console.error('Error setting up response time chart:', error);
            this.chartsInitializing = false;
          }
        }

        // Distribution Chart
        const distCtx = distCanvas;
        if (distCtx && distCtx.getContext && typeof Chart !== 'undefined') {
          try {
            // Verify canvas context exists
            const ctx = distCtx.getContext('2d');
            if (!ctx) {
              this.chartsInitializing = false;
              return;
            }
            // Ensure canvas has proper dimensions
            const rect = distCtx.getBoundingClientRect();
            if (
              distCtx.width === 0 ||
              distCtx.height === 0 ||
              rect.width === 0 ||
              rect.height === 0
            ) {
              distCtx.width = rect.width || 400;
              distCtx.height = rect.height || 200;
            }
            // Create chart with plain data (not reactive)
            try {
              const dt = this._chartTheme();
              const chartInstance = new Chart(distCtx, {
                type: 'bar',
                data: {
                  labels: ['<100ms', '100-200ms', '200-500ms', '500-1000ms', '1-2s', '>2s'],
                  datasets: [
                    {
                      label: 'Requests',
                      data: [0, 0, 0, 0, 0, 0],
                      backgroundColor: [
                        'rgba(34, 197, 94, 0.85)',
                        'rgba(59, 130, 246, 0.85)',
                        'rgba(251, 191, 36, 0.85)',
                        'rgba(249, 115, 22, 0.85)',
                        'rgba(239, 68, 68, 0.85)',
                        'rgba(220, 38, 38, 0.85)',
                      ],
                      borderRadius: 4,
                      borderSkipped: false,
                    },
                  ],
                },
                options: {
                  responsive: true,
                  maintainAspectRatio: false,
                  layout: { padding: { top: 4, right: 4, bottom: 0, left: 2 } },
                  plugins: {
                    legend: { display: false },
                    tooltip: {
                      backgroundColor: dt.tooltipBg,
                      titleColor: dt.tooltipTitle,
                      bodyColor: dt.tooltipBody,
                      borderColor: dt.tooltipBorder,
                      borderWidth: 1,
                      padding: 10,
                      cornerRadius: 8,
                    },
                  },
                  scales: {
                    x: {
                      grid: { display: false },
                      ticks: {
                        color: dt.tickMuted,
                        font: { size: 10, family: dt.font },
                        maxRotation: 45,
                      },
                      border: { display: false },
                    },
                    y: {
                      beginAtZero: true,
                      grace: '8%',
                      grid: { color: dt.grid, drawBorder: false },
                      ticks: {
                        color: dt.tickMuted,
                        maxTicksLimit: 6,
                        font: { size: 10, family: dt.font },
                      },
                      border: { display: false },
                    },
                  },
                },
              });
              // Store chart outside Vue reactivity
              window.ftChartInstances.distribution = chartInstance;
              this.charts.distribution = chartInstance; // Keep reference for checks
            } catch (error) {
              console.error('Error initializing distribution chart:', error);
              this.chartsInitializing = false;
              return;
            }
          } catch (error) {
            console.error('Error setting up distribution chart:', error);
            this.chartsInitializing = false;
          }
        }

        this.chartsInitializing = false;

        // Apply any metrics / time-series that arrived while charts were not ready
        let replayedSeries = false;
        if (this.pendingChartSeries) {
          const series = this.pendingChartSeries;
          this.pendingChartSeries = null;
          this.replayChartSeries(series);
          replayedSeries = true;
        }
        if (this.pendingChartMetrics) {
          const pending = this.pendingChartMetrics;
          this.pendingChartMetrics = null;
          if (replayedSeries) {
            this.syncDistributionChart(pending);
          } else {
            this.updateCharts(pending);
          }
        }
      };

      // Try to initialize immediately, then retry if needed
      this.$nextTick(() => {
        setTimeout(initChart, 100);
      });
    },

    updateCharts(metrics) {
      if (!metrics) {
        return;
      }

      // Always update charts, even if page not visible (for final results)
      // Store latest metrics
      this.latestChartMetrics = metrics;

      // Batch chart updates using requestAnimationFrame
      if (this.chartUpdatePending) {
        return;
      }

      this.chartUpdatePending = true;
      this.chartUpdateRAF = requestAnimationFrame(() => {
        this.chartUpdatePending = false;
        if (this.latestChartMetrics) {
          this.performChartUpdate(this.latestChartMetrics);
          this.latestChartMetrics = null;
        }
      });
    },

    performChartUpdate(metrics) {
      if (!metrics) {
        return;
      }

      // Ensure charts are initialized
      if (!window.ftChartInstances.requests || !window.ftChartInstances.responseTime) {
        // Persist metrics so they are applied the moment init finishes
        this.pendingChartMetrics = metrics;
        if (!this.chartsInitializing && typeof Chart !== 'undefined') {
          this.initializeCharts();
        }
        return;
      }

      // Check if charts are valid
      if (
        !window.ftChartInstances.requests.canvas ||
        !window.ftChartInstances.responseTime.canvas
      ) {
        // Reinitialize charts if canvas is missing
        if (typeof Chart !== 'undefined' && !this.chartsInitializing) {
          this.initializeCharts();
        }
        return;
      }

      const now = this.formatTimeTehran();

      // Prefer the server's rolling-window RPS (same as the "Requests/s" card). Plotting
      // delta(count)/delta(poll interval) makes the line sawtooth when polls are uneven.
      const nowMs = Date.now();
      const cumulativeCount = Number(metrics.http_reqs?.count || 0);
      const serverRps = metrics.http_reqs?.rate;
      let rpsForChart;
      if (serverRps != null && Number.isFinite(Number(serverRps))) {
        rpsForChart = Number(Number(serverRps).toFixed(2));
      } else if (this._lastReqCount === null) {
        const elapsedSinceStart = this.startTime
          ? Math.max(0.5, (nowMs - this.startTime.getTime()) / 1000)
          : 1;
        rpsForChart = Number((cumulativeCount / elapsedSinceStart).toFixed(2));
      } else {
        const countDelta = Math.max(0, cumulativeCount - this._lastReqCount);
        const elapsedSec = this._lastMetricsMs
          ? Math.max(0.1, (nowMs - this._lastMetricsMs) / 1000)
          : 1;
        rpsForChart = Number((countDelta / elapsedSec).toFixed(2));
      }
      this._lastReqCount = cumulativeCount;
      this._lastMetricsMs = nowMs;

      // Update Requests Chart
      try {
        const rps = rpsForChart;
        const chart = window.ftChartInstances.requests;
        if (chart && chart.data && chart.data.datasets && chart.data.datasets[0]) {
          // Always update chart, even if rate is 0, to show the chart is working
          // Use direct array access to avoid reactivity issues
          const { labels } = chart.data;
          const { data } = chart.data.datasets[0];

          labels.push(now);
          data.push(rps);

          // Keep only last 30 data points
          if (labels.length > 30) {
            labels.shift();
            data.shift();
          }

          // Use silent update to avoid animation issues
          chart.update('none');
        }
      } catch (error) {
        console.error('Error updating requests chart:', error);
        // Try to reinitialize if chart is corrupted
        if (window.ftChartInstances.requests) {
          try {
            window.ftChartInstances.requests.destroy();
          } catch {
            // Ignore
          }
          window.ftChartInstances.requests = null;
          this.charts.requests = null;
          if (typeof Chart !== 'undefined') {
            this.initializeCharts();
          }
        }
      }

      // Update Response Time Chart
      try {
        const avg = Number(metrics.http_req_duration?.avg || 0); // Ensure primitive value
        const chart = window.ftChartInstances.responseTime;
        if (chart && chart.data && chart.data.datasets && chart.data.datasets[0]) {
          // Always update chart, even if avg is 0, to show the chart is working
          // Use direct array access to avoid reactivity issues
          const { labels } = chart.data;
          const { data } = chart.data.datasets[0];

          labels.push(now);
          data.push(avg);

          // Keep only last 30 data points
          if (labels.length > 30) {
            labels.shift();
            data.shift();
          }

          // Use silent update to avoid animation issues
          chart.update('none');
        }
      } catch (error) {
        console.error('Error updating response time chart:', error);
        // Try to reinitialize if chart is corrupted
        if (window.ftChartInstances.responseTime) {
          try {
            window.ftChartInstances.responseTime.destroy();
          } catch {
            // Ignore
          }
          window.ftChartInstances.responseTime = null;
          this.charts.responseTime = null;
          if (typeof Chart !== 'undefined') {
            this.initializeCharts();
          }
        }
      }

      this.syncDistributionChart(metrics);
    },

    syncDistributionChart(metrics) {
      if (!metrics || !window.ftChartInstances.distribution || !metrics.http_req_duration) {
        return;
      }
      try {
        const distribution = this.calculateDistribution(metrics);
        const chart = window.ftChartInstances.distribution;
        if (chart && chart.data && chart.data.datasets && chart.data.datasets[0]) {
          chart.data.datasets[0].data = [...distribution];
          chart.update('none');
        }
      } catch (error) {
        console.error('Error updating distribution chart:', error);
      }
    },

    calculateDistribution(metrics) {
      // Use actual distribution from server if available
      const distribution = metrics.http_req_duration?.distribution;
      if (distribution) {
        // Return distribution in the order expected by the chart
        return [
          distribution['<100ms'] || 0,
          distribution['100-200ms'] || 0,
          distribution['200-500ms'] || 0,
          distribution['500-1000ms'] || 0,
          distribution['1-2s'] || 0,
          distribution['>2s'] || 0,
        ];
      }

      // Fallback: use total count if distribution not available
      const total = metrics.http_reqs?.count || 0;
      if (total === 0) {
        return [0, 0, 0, 0, 0, 0];
      }

      // Estimate distribution from request volume (fallback when histogram unavailable)
      return [
        Math.floor(total * 0.3), // <100ms
        Math.floor(total * 0.25), // 100-200ms
        Math.floor(total * 0.2), // 200-500ms
        Math.floor(total * 0.15), // 500-1000ms
        Math.floor(total * 0.08), // 1-2s
        Math.floor(total * 0.02), // >2s
      ];
    },
  };

  global.FasterTestDashboardCharts = { methods };
})(typeof window !== 'undefined' ? window : globalThis);
