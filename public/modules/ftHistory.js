/**
 * FasterTest dashboard — history & HTML reports (Vue methods mixin, classic script).
 */
(function (global) {
  'use strict';

  const methods = {
    // History
    async viewTestResults(testId) {
      try {
        this.showModal = true;
        this.modalLoading = true;
        this.currentTestId = testId;

        const response = await apiFetch(`${API_BASE}/results/${testId}`);
        const result = await response.json();

        if (result.success && result.data) {
          this.testResults = result.data;
        } else {
          this.testResults = null;
        }
      } catch (error) {
        console.error('Error loading test results:', error);
        this.testResults = null;
      } finally {
        this.modalLoading = false;
      }
    },

    async deleteTestHistory(testId) {
      const ok = await this.showConfirm({
        title: 'Delete test history',
        message: `Remove "${testId}" from history? The test results file will also be deleted.`,
        confirmLabel: 'Delete',
      });
      if (!ok) {
        return;
      }

      try {
        const response = await apiFetch(`${API_BASE}/history/${testId}`, {
          method: 'DELETE',
        });
        const result = await response.json();

        if (result.success) {
          this.showToast('Test history deleted successfully', 'success');
          this.loadHistory();
        } else {
          this.showToast(result.error || 'Failed to delete test history', 'error');
        }
      } catch (error) {
        console.error('Error deleting test history:', error);
        this.showToast(`Failed to delete test history: ${error.message}`, 'error');
      }
    },

    async deleteAllTestHistory() {
      if (!this.authUser || this.authUser.role !== 'admin') {
        return;
      }
      const n = this.testHistory.length;
      if (!n) {
        return;
      }
      const ok = await this.showConfirm({
        title: 'Delete all test history?',
        message: `This removes all ${n} recorded run(s) from the list and deletes their saved result files on the server. Other users will see an empty history. This cannot be undone.`,
        confirmLabel: 'Delete all',
        confirmStyle: 'danger',
      });
      if (!ok) {
        return;
      }
      try {
        // POST avoids reverse proxies that mishandle DELETE and return HTML (breaks response.json()).
        const response = await apiFetch(`${API_BASE}/history/clear`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        const raw = await response.text();
        const ct = (response.headers.get('content-type') || '').toLowerCase();
        let result;
        if (ct.includes('application/json')) {
          try {
            result = JSON.parse(raw);
          } catch {
            this.showToast('Server returned invalid JSON for clear history.', 'error');
            return;
          }
        } else {
          this.showToast(
            `Clear history failed (${response.status}): got HTML instead of JSON. Check that requests reach this app’s /api (not only the static page).`,
            'error'
          );
          return;
        }
        if (result.success) {
          const d = result.data?.deletedCount ?? n;
          this.showToast(`Deleted ${d} history entr${d === 1 ? 'y' : 'ies'}`, 'success');
          await this.loadHistory();
          if (this.currentTestId && !this.testHistory.find((t) => t.id === this.currentTestId)) {
            this.closeModal();
          }
        } else {
          this.showToast(result.error || 'Failed to clear history', 'error');
        }
      } catch (error) {
        console.error('Error clearing test history:', error);
        this.showToast(`Failed to clear history: ${error.message}`, 'error');
      }
    },

    async exportHTMLReport() {
      let results = this.testResults;

      // If no test results loaded, fetch them
      if (!results && this.currentTestId) {
        try {
          const response = await apiFetch(`${API_BASE}/results/${this.currentTestId}`);
          const result = await response.json();

          if (result.success && result.data) {
            results = result.data;
          } else {
            this.showToast(result.error || 'Failed to load test results', 'error');
            return;
          }
        } catch (error) {
          this.showToast(`Failed to load test results: ${error.message}`, 'error');
          console.error(error);
          return;
        }
      }

      if (!results) {
        this.showToast('No test selected. Please select a test first.', 'warning');
        return;
      }

      try {
        let logoDataUri = await this.fetchAssetAsDataUrl('assets/favicon.jpg');
        if (!logoDataUri) {
          logoDataUri = await this.fetchAssetAsDataUrl('assets/logo.jpg');
        }
        const html = await this.generateHTMLReport(results, { logoDataUri });
        const dataBlob = new Blob([html], { type: 'text/html' });
        const url = URL.createObjectURL(dataBlob);
        const link = document.createElement('a');
        link.href = url;
        const { run } = results;
        const slug = (run && run.scenarioSlug) || 'scenario';
        const st = (run && run.status) || 'export';
        const idPart = this.currentTestId || run?.runId || 'run';
        const fileSafe = `${slug}__load-test__${st}__${idPart}`
          .replace(/[^a-zA-Z0-9._-]+/g, '-')
          .replace(/-+/g, '-');
        link.download = `${fileSafe}.html`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        this.showToast('HTML report exported successfully', 'success');
      } catch (error) {
        this.showToast(`Failed to export HTML report: ${error.message}`, 'error');
        console.error(error);
      }
    },

    /**
     * Embed panel logo (or other static asset) as a data URL so downloaded HTML works as file://
     */
    async fetchAssetAsDataUrl(relativePath) {
      try {
        const url = new URL(relativePath, window.location.href).href;
        const r = await fetch(url, { cache: 'force-cache' });
        if (!r.ok) {
          return null;
        }
        const blob = await r.blob();
        return await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = reject;
          fr.readAsDataURL(blob);
        });
      } catch {
        return null;
      }
    },

    /** Full Chart.js UMD source for self-contained HTML (file:// cannot load CDN scripts). */
    async loadChartUmdForReport() {
      const tryFetch = async (url) => {
        try {
          const r = await fetch(url, { cache: 'force-cache' });
          if (r.ok) {
            return await r.text();
          }
        } catch {
          /* ignore */
        }
        return '';
      };
      const base = window.location.href;
      let text = await tryFetch(new URL('vendor/chart.js/chart.umd.js', base).href);
      if (!text) {
        text = await tryFetch('https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js');
      }
      return text;
    },

    escHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    async generateHTMLReport(results, options = {}) {
      const theme = await import(new URL('reportHtmlTheme.js', window.location.href).href);
      const logoDataUri = options.logoDataUri || theme.REPORT_LOGO_DATA_URI;
      const run = results.run || null;
      const chartSeries = results.chartSeries || null;
      const m = results.metrics || {};
      const httpReqs = m.http_reqs || {};
      const httpReqDuration = m.http_req_duration || {};
      const httpReqFailed = m.http_req_failed || {};
      const dataReceived = m.data_received || {};
      const dataSent = m.data_sent || {};
      const checks = m.checks || {};
      const iterationDuration = m.iteration_duration || {};
      const iterations = m.iterations || {};
      const vus = m.vus || {};

      const totalRequests = httpReqs.count || 0;
      const requestsPerSec = (httpReqs.rate || 0).toFixed(2);
      const avgResponseTime = Math.round(httpReqDuration.avg || 0);
      const p95ResponseTime = Math.round(httpReqDuration.values?.p95 || 0);
      const p99ResponseTime = Math.round(httpReqDuration.values?.p99 || 0);
      const minResponseTime = Math.round(httpReqDuration.min || 0);
      const maxResponseTime = Math.round(httpReqDuration.max || 0);

      // Calculate error rate from count if available, otherwise use rate
      let errorRate = '0.00';
      if (httpReqFailed.count !== undefined && httpReqs.count !== undefined && httpReqs.count > 0) {
        errorRate = ((httpReqFailed.count / httpReqs.count) * 100).toFixed(2);
      } else if (httpReqFailed.rate !== undefined) {
        const { rate } = httpReqFailed;
        errorRate = (rate > 1 ? rate : rate * 100).toFixed(2);
      } else if (httpReqFailed.values && httpReqFailed.values.rate !== undefined) {
        const { rate } = httpReqFailed.values;
        errorRate = (rate > 1 ? rate : rate * 100).toFixed(2);
      }

      const failureRate =
        checks.failRate !== undefined
          ? (checks.failRate * 100).toFixed(2)
          : checks.failed && checks.count
            ? ((checks.failed / checks.count) * 100).toFixed(2)
            : errorRate;
      const dataReceivedFormatted = this.formatBytes(dataReceived.count || 0);
      const dataSentFormatted = this.formatBytes(dataSent.count || 0);
      const checksPassed = checks.passes || 0;
      const checksFailed = checks.failed || 0;
      const checksTotal = checks.count || 0;
      const checksRate = (checks.rate || 0).toFixed(2);

      // Extract individual check results
      const individualChecks = [];
      if (checks && typeof checks === 'object') {
        for (const [checkName, checkData] of Object.entries(checks)) {
          if (
            checkName !== 'passes' &&
            checkName !== 'fails' &&
            checkName !== 'count' &&
            checkName !== 'rate' &&
            checkName !== 'failed' &&
            checkName !== 'failRate' &&
            checkData &&
            typeof checkData === 'object'
          ) {
            const passes = checkData.passes || checkData.pass || 0;
            const fails = checkData.fails || checkData.fail || 0;
            const total = passes + fails;
            if (total > 0) {
              individualChecks.push({
                name: checkName,
                passes,
                fails,
                total,
                passRate: ((passes / total) * 100).toFixed(1),
              });
            }
          }
        }
      }

      // Extract threshold information if available
      const thresholds = [];
      if (m.thresholds) {
        for (const [metricName, thresholdData] of Object.entries(m.thresholds)) {
          if (thresholdData && typeof thresholdData === 'object') {
            thresholds.push({
              metric: metricName,
              ...thresholdData,
            });
          }
        }
      }

      // Check for threshold status in individual metrics
      const checkThresholds = (metricName, metricData) => {
        if (metricData && metricData.thresholds) {
          for (const [thresholdName, thresholdResult] of Object.entries(metricData.thresholds)) {
            if (thresholdResult && typeof thresholdResult === 'object') {
              thresholds.push({
                metric: metricName,
                threshold: thresholdName,
                ok: thresholdResult.ok !== false,
                ...thresholdResult,
              });
            }
          }
        }
      };

      // Check common metrics for thresholds
      checkThresholds('http_req_duration', httpReqDuration);
      checkThresholds('http_req_failed', httpReqFailed);
      checkThresholds('http_reqs', httpReqs);
      checkThresholds('data_received', dataReceived);
      checkThresholds('data_sent', dataSent);
      checkThresholds('iteration_duration', iterationDuration);

      // If no thresholds found, create default ones based on values
      if (thresholds.length === 0) {
        thresholds.push(
          {
            metric: 'http_req_duration',
            threshold: 'p(95)<2000',
            ok: p95ResponseTime < 2000,
            value: `${p95ResponseTime}ms`,
          },
          {
            metric: 'http_req_failed',
            threshold: 'rate<0.05',
            ok: parseFloat(errorRate) < 5,
            value: `${errorRate}%`,
          },
          {
            metric: 'http_reqs',
            threshold: 'rate>1',
            ok: parseFloat(requestsPerSec) > 1,
            value: `${requestsPerSec}/s`,
          }
        );
      }

      const scenarioTitle = run?.scenarioSlug
        ? theme.formatScenarioTitle(run.scenarioSlug)
        : this.currentTestName || this.currentTestId || 'Load test run';
      const testName = this.escHtml(scenarioTitle);
      const docTitle = theme.escapeHtml(theme.reportDocumentTitle(run));
      const generatedStamp =
        typeof theme.formatNowInReportTz === 'function'
          ? `${theme.formatNowInReportTz()} · Asia/Tehran`
          : new Date().toISOString();
      // generatedStamp used in report header; reportDate alias removed (unused)
      const chartJsInline = await this.loadChartUmdForReport();

      const errNum = parseFloat(errorRate);
      const errTile = errNum < 1 ? '' : errNum < 5 ? ' accent-warn' : ' accent-danger';
      const errValCls = errNum < 1 ? ' ok' : errNum < 5 ? ' warn' : ' bad';
      const avgCls = avgResponseTime < 200 ? ' ok' : avgResponseTime < 500 ? ' warn' : ' bad';
      const p95Cls = p95ResponseTime < 500 ? ' ok' : p95ResponseTime < 1000 ? ' warn' : ' bad';
      const p99Cls = p99ResponseTime < 1000 ? ' ok' : p99ResponseTime < 2000 ? ' warn' : ' bad';

      return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${docTitle}</title>
  <style>${theme.REPORT_PANEL_CSS}</style>
</head>
<body>
  <div class="report-wrap">
    <div class="report-shell">
      ${theme.reportHeaderHtml({
        logoDataUri,
        metaTitle: scenarioTitle,
        metaCaption: `Generated ${generatedStamp}`,
      })}
      <div class="report-body">
        <div class="report-title-block">
          <h1 class="report-title">${testName}</h1>
          <p class="report-subtitle">k6 metrics export · same layout as the app dashboard</p>
        </div>
        ${theme.reportRunSectionHtml(run)}
        ${theme.buildReportChartsBlock(chartSeries, m, { chartJsInline })}
        <div class="summary-grid">
          <div class="metric-tile">
            <div class="metric-label">Total requests</div>
            <div class="metric-value">${totalRequests.toLocaleString()}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">Requests / second</div>
            <div class="metric-value ok">${requestsPerSec}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">Avg response time</div>
            <div class="metric-value${avgCls}">${avgResponseTime}<span style="font-size:0.85rem;font-weight:600;color:var(--slate-500)">ms</span></div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">P95 response</div>
            <div class="metric-value${p95Cls}">${p95ResponseTime}<span style="font-size:0.85rem;font-weight:600;color:var(--slate-500)">ms</span></div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">P99 response</div>
            <div class="metric-value${p99Cls}">${p99ResponseTime}<span style="font-size:0.85rem;font-weight:600;color:var(--slate-500)">ms</span></div>
          </div>
          <div class="metric-tile${errTile}">
            <div class="metric-label">Error rate</div>
            <div class="metric-value${errValCls}">${errorRate}%</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">Data received</div>
            <div class="metric-value">${dataReceivedFormatted}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">Data sent</div>
            <div class="metric-value">${dataSentFormatted}</div>
          </div>
        </div>

        <div class="section">
          <h2 class="section-title">Response time statistics</h2>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>Value</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Minimum</td>
                  <td>${minResponseTime}ms</td>
                </tr>
                <tr>
                  <td>Average</td>
                  <td>${avgResponseTime}ms</td>
                </tr>
                <tr>
                  <td>P95 (95th percentile)</td>
                  <td>${p95ResponseTime}ms</td>
                </tr>
                <tr>
                  <td>P99 (99th percentile)</td>
                  <td>${p99ResponseTime}ms</td>
                </tr>
                <tr>
                  <td>Maximum</td>
                  <td>${maxResponseTime}ms</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="section">
          <h2 class="section-title">Check results summary</h2>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Count</th>
                  <th>Percentage</th>
                  <th>Rate</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><span class="badge success">Passed</span></td>
                  <td>${checksPassed}</td>
                  <td>${checksTotal > 0 ? ((checksPassed / checksTotal) * 100).toFixed(2) : 0}%</td>
                  <td>${checksRate}/s</td>
                </tr>
                <tr>
                  <td><span class="badge error">Failed</span></td>
                  <td>${checksFailed}</td>
                  <td>${checksTotal > 0 ? ((checksFailed / checksTotal) * 100).toFixed(2) : 0}%</td>
                  <td>-</td>
                </tr>
                <tr>
                  <td><strong>Total</strong></td>
                  <td><strong>${checksTotal}</strong></td>
                  <td><strong>100%</strong></td>
                  <td><strong>${checksRate}/s</strong></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        ${
          individualChecks.length > 0
            ? `
        <div class="section">
          <h2 class="section-title">Individual check results</h2>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Check name</th>
                  <th>Pass rate</th>
                  <th>Passed</th>
                  <th>Failed</th>
                  <th>Total</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${individualChecks
                  .map(
                    (check) => `
                <tr>
                  <td><code>${this.escHtml(check.name)}</code></td>
                  <td>${this.escHtml(check.passRate)}%</td>
                  <td><span class="badge success">✓ ${this.escHtml(check.passes)}</span></td>
                  <td><span class="badge ${check.fails > 0 ? 'error' : 'success'}">✗ ${this.escHtml(check.fails)}</span></td>
                  <td>${this.escHtml(check.total)}</td>
                  <td><span class="badge ${parseFloat(check.passRate) >= 100 ? 'success' : parseFloat(check.passRate) >= 90 ? 'warning' : 'error'}">${parseFloat(check.passRate) >= 100 ? 'Pass' : parseFloat(check.passRate) >= 90 ? 'Warning' : 'Fail'}</span></td>
                </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
        `
            : ''
        }

        ${
          thresholds.length > 0
            ? `
        <div class="section">
          <h2 class="section-title">Threshold status</h2>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>Threshold</th>
                  <th>Value</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${thresholds
                  .map((threshold) => {
                    const thresholdName = threshold.threshold || threshold.metric || 'N/A';
                    const thresholdValue = threshold.value || threshold.actual || 'N/A';
                    const isOk = threshold.ok !== false;
                    return `
                <tr>
                  <td><code>${this.escHtml(threshold.metric)}</code></td>
                  <td>${this.escHtml(thresholdName)}</td>
                  <td>${this.escHtml(thresholdValue)}</td>
                  <td><span class="badge ${isOk ? 'success' : 'error'}">${isOk ? '✓ Pass' : '✗ Fail'}</span></td>
                </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
        `
            : ''
        }

        <div class="section">
          <h2 class="section-title">Execution information</h2>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>Value</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Total iterations</td>
                  <td>${iterations.count || 0}</td>
                </tr>
                <tr>
                  <td>Iterations per second</td>
                  <td>${(iterations.rate || 0).toFixed(2)}/s</td>
                </tr>
                <tr>
                  <td>Avg iteration duration</td>
                  <td>${iterationDuration.avg ? `${(iterationDuration.avg / 1000).toFixed(2)}s` : 'N/A'}</td>
                </tr>
                <tr>
                  <td>P95 iteration duration</td>
                  <td>${iterationDuration.values?.p95 ? `${(iterationDuration.values.p95 / 1000).toFixed(2)}s` : 'N/A'}</td>
                </tr>
                <tr>
                  <td>Max virtual users</td>
                  <td>${vus.max || 0}</td>
                </tr>
                <tr>
                  <td>Min virtual users</td>
                  <td>${vus.min || 0}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="section">
          <h2 class="section-title">Performance summary</h2>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>Value</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Requests per second</td>
                  <td>${requestsPerSec}</td>
                  <td><span class="badge success">Good</span></td>
                </tr>
                <tr>
                  <td>Average response time</td>
                  <td>${avgResponseTime}ms</td>
                  <td><span class="badge ${avgResponseTime < 200 ? 'success' : avgResponseTime < 500 ? 'warning' : 'error'}">${avgResponseTime < 200 ? 'Excellent' : avgResponseTime < 500 ? 'Good' : 'Needs improvement'}</span></td>
                </tr>
                <tr>
                  <td>Error rate</td>
                  <td>${errorRate}%</td>
                  <td><span class="badge ${parseFloat(errorRate) < 1 ? 'success' : parseFloat(errorRate) < 5 ? 'warning' : 'error'}">${parseFloat(errorRate) < 1 ? 'Low' : parseFloat(errorRate) < 5 ? 'Moderate' : 'High'}</span></td>
                </tr>
                <tr>
                  <td>Failure rate</td>
                  <td>${failureRate}%</td>
                  <td><span class="badge ${parseFloat(failureRate) < 1 ? 'success' : parseFloat(failureRate) < 5 ? 'warning' : 'error'}">${parseFloat(failureRate) < 1 ? 'Low' : parseFloat(failureRate) < 5 ? 'Moderate' : 'High'}</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <footer class="report-footer">
        <p>FasterTest · FasterTest · ${generatedStamp}</p>
      </footer>
    </div>
  </div>
</body>
</html>`;
    },

    /**
     * History duration: completed runs show configured scenario length (e.g. 10s). Stopped/failed/paused
     * use wall start→end so “Duration” matches Started/Ended when the run did not finish the plan.
     */
    historyDisplayDuration(test) {
      if (!test) {
        return '-';
      }
      const status = String(test.status || '').toLowerCase();
      if (status === 'completed' && test.configuredDuration) {
        const sec = this.parseDuration(test.configuredDuration);
        if (sec != null && sec > 0) {
          return this.formatDuration(sec);
        }
        return String(test.configuredDuration);
      }
      if (test.startTime && test.endTime) {
        return this.calculateDuration(test.startTime, test.endTime);
      }
      if (test.configuredDuration) {
        const sec = this.parseDuration(test.configuredDuration);
        if (sec != null && sec > 0) {
          return this.formatDuration(sec);
        }
        return String(test.configuredDuration);
      }
      return '-';
    },

    historyDurationTooltip(test) {
      if (!test) {
        return '';
      }
      const status = String(test.status || '').toLowerCase();
      if (status === 'completed' && test.configuredDuration) {
        const sec = this.parseDuration(test.configuredDuration);
        if (sec != null && sec > 0) {
          return 'Configured scenario duration. Started/Ended include k6 startup and teardown on the server.';
        }
      }
      if (test.startTime && test.endTime) {
        return 'Time from start to end of this run (wall clock).';
      }
      if (test.configuredDuration) {
        return 'Configured k6 run length.';
      }
      return '';
    },
  };

  global.FasterTestHistory = { methods };
})(typeof window !== 'undefined' ? window : globalThis);
