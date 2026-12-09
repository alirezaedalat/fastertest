/**
 * k6 NDJSON results parsing and live metric aggregation.
 * @module server/metrics/ndjsonMetrics
 */

import { existsSync, readFileSync, statSync, openSync, readSync, closeSync } from 'fs';
import { TEST_LIMITS } from '../../utils/constants.js';
import { logger } from '../../utils/logger.js';

/**
 * Minimum elapsed span (seconds) used as the denominator when inferring HTTP
 * request rate from consecutive samples. Without this, a tight cluster of early
 * points (e.g. 2 reqs in 0.2 s) reports as a huge spike (10 req/s) instead of
 * matching steady scenarios targeting ~2 req/s.
 */
export const MIN_HTTP_REQ_RATE_WINDOW_SEC = 1;

/**
 * Track a failed request into the failureInfo map
 * failureInfo[urlName][statusCode] = { count, errors[] }
 */
export function trackFailure(failureInfo, tags) {
  if (!tags) {
    return;
  }
  const urlName = tags.name || '__total__';
  const status = String(tags.status || '0');
  const error = tags.error || '';
  const errorCode = tags.error_code ? String(tags.error_code) : '';
  const endpoint = tags.url || '';
  const method = tags.method || '';

  if (!failureInfo[urlName]) {
    failureInfo[urlName] = {};
  }
  if (!failureInfo[urlName][status]) {
    failureInfo[urlName][status] = { count: 0, errors: [], endpoints: [], method, errorCode };
  }
  failureInfo[urlName][status].count++;
  if (error && !failureInfo[urlName][status].errors.includes(error)) {
    failureInfo[urlName][status].errors.push(error);
  }
  if (endpoint && !failureInfo[urlName][status].endpoints.includes(endpoint)) {
    failureInfo[urlName][status].endpoints.push(endpoint);
  }
}

/**
 * Calculate percentile from sorted array
 */
export function calculatePercentile(sortedValues, percentile) {
  if (!sortedValues || sortedValues.length === 0) {
    return 0;
  }
  const index = Math.ceil((percentile / 100) * sortedValues.length) - 1;
  return sortedValues[Math.max(0, Math.min(index, sortedValues.length - 1))];
}

/**
 * Calculate response time distribution from raw values
 */
export function calculateResponseTimeDistribution(values) {
  if (!values || values.length === 0) {
    return {
      '<100ms': 0,
      '100-200ms': 0,
      '200-500ms': 0,
      '500-1000ms': 0,
      '1-2s': 0,
      '>2s': 0,
    };
  }

  const distribution = {
    '<100ms': 0,
    '100-200ms': 0,
    '200-500ms': 0,
    '500-1000ms': 0,
    '1-2s': 0,
    '>2s': 0,
  };

  for (const value of values) {
    if (value < 100) {
      distribution['<100ms']++;
    } else if (value < 200) {
      distribution['100-200ms']++;
    } else if (value < 500) {
      distribution['200-500ms']++;
    } else if (value < 1000) {
      distribution['500-1000ms']++;
    } else if (value < 2000) {
      distribution['1-2s']++;
    } else {
      distribution['>2s']++;
    }
  }

  return distribution;
}

/**
 * @param {string[]} lines
 */
export function parseNDJSONLines(lines) {
  if (!lines || lines.length === 0) {
    return null;
  }
  try {
    const allMetrics = {};
    const failureInfo = {};
    const chartBuckets = {};
    let validLines = 0;

    for (const line of lines) {
      try {
        const parsed = JSON.parse(line);
        validLines++;
        if (parsed.type === 'Point' && parsed.data && parsed.metric) {
          const metricName = parsed.metric;
          const { value, time, tags } = parsed.data;

          if (!allMetrics[metricName]) {
            allMetrics[metricName] = { values: [], times: [] };
          }
          allMetrics[metricName].values.push(value);
          allMetrics[metricName].times.push(time);

          const tagName = tags && tags.name;
          if (
            tagName &&
            (metricName === 'http_req_duration' ||
              metricName === 'http_reqs' ||
              metricName === 'http_req_failed')
          ) {
            const taggedKey = `${metricName}__url__${tagName}`;
            if (!allMetrics[taggedKey]) {
              allMetrics[taggedKey] = { values: [], times: [] };
            }
            allMetrics[taggedKey].values.push(value);
            allMetrics[taggedKey].times.push(time);
          }

          if (metricName === 'http_req_failed' && value === 1) {
            trackFailure(failureInfo, tags);
          }

          if (metricName === 'http_reqs' || metricName === 'http_req_duration') {
            const d = new Date(time);
            const key = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
            if (!chartBuckets[key]) {
              chartBuckets[key] = { reqs: 0, durations: [] };
            }
            if (metricName === 'http_reqs') {
              chartBuckets[key].reqs += value;
            }
            if (metricName === 'http_req_duration') {
              chartBuckets[key].durations.push(value);
            }
          }
        }
      } catch {
        /* skip invalid JSON lines */
      }
    }

    if (validLines === 0) {
      return null;
    }

    const chartSeries = { times: [], rps: [], avgResponseTime: [] };
    for (const key of Object.keys(chartBuckets).sort()) {
      const b = chartBuckets[key];
      chartSeries.times.push(key);
      chartSeries.rps.push(b.reqs);
      chartSeries.avgResponseTime.push(
        b.durations.length > 0 ? b.durations.reduce((a, c) => a + c, 0) / b.durations.length : 0
      );
    }

    return {
      allMetrics,
      failureInfo,
      summary: { totalLines: lines.length, validLines },
      chartSeries,
    };
  } catch (err) {
    logger.error({ err, event: 'ndjson_parse_error' }, 'ndjson_parse_error');
    return null;
  }
}

export function parseNDJSONMerged(filePaths) {
  const lines = [];
  for (const fp of filePaths) {
    if (!fp || !existsSync(fp)) {
      continue;
    }
    try {
      const content = readFileSync(fp, 'utf-8');
      for (const line of content.trim().split('\n')) {
        if (line.trim()) {
          lines.push(line);
        }
      }
    } catch {
      /* skip unreadable segment */
    }
  }
  return parseNDJSONLines(lines);
}

/**
 * Parse a k6 NDJSON results file into structured metric data.
 * Returns { allMetrics, failureInfo, summary } or null if the file is
 * missing / empty / completely unparseable.
 */
export function readNdjsonContent(filePath) {
  const stat = statSync(filePath);
  const maxParse = TEST_LIMITS.MAX_REPORT_PARSE_BYTES;
  if (stat.size <= maxParse) {
    return readFileSync(filePath, 'utf-8');
  }
  const fd = openSync(filePath, 'r');
  const buf = Buffer.alloc(maxParse);
  readSync(fd, buf, 0, maxParse, stat.size - maxParse);
  closeSync(fd);
  let content = buf.toString('utf-8');
  const firstNl = content.indexOf('\n');
  if (firstNl >= 0) {
    content = content.slice(firstNl + 1);
  }
  logger.warn(
    { event: 'ndjson_tail_parse', filePath, sizeMb: Number((stat.size / 1e6).toFixed(1)) },
    'ndjson_tail_parse'
  );
  return content;
}

export function parseNDJSONFile(filePath) {
  if (!filePath || !existsSync(filePath)) {
    return null;
  }
  try {
    const content = readNdjsonContent(filePath);
    const lines = content
      .trim()
      .split('\n')
      .filter((l) => l.trim());
    return parseNDJSONLines(lines);
  } catch (err) {
    logger.error({ err, event: 'ndjson_read_error', filePath }, 'ndjson_read_error');
    return null;
  }
}

/**
 * Aggregate metrics from raw points
 */
export function aggregateMetrics(allMetrics, failureInfo = {}) {
  const aggregated = {};

  for (const [metricName, data] of Object.entries(allMetrics)) {
    if (!data.values || data.values.length === 0) {
      continue;
    }

    const { values } = data;
    const { times } = data;
    const count = values.length;

    // Strip the __url__<name> suffix so tagged metrics are handled the same as base metrics
    const baseMetricName = metricName.split('__url__')[0];

    const isCounter =
      baseMetricName.includes('_reqs') ||
      baseMetricName.includes('received') ||
      baseMetricName.includes('sent') ||
      baseMetricName.includes('iterations') ||
      baseMetricName === 'checks';

    // For counter metrics, handle differently based on metric type
    if (isCounter) {
      if (baseMetricName === 'http_reqs' || baseMetricName === 'iterations') {
        // For http_reqs and iterations, each Point with value=1 represents one event
        // Total count is the number of Points (or sum of values)
        const sum = values.reduce((a, b) => a + b, 0);
        const totalCount = sum > 0 ? sum : count;

        // Calculate rate: events per second using a rolling window
        // Use last 5 seconds of data for more accurate real-time rate
        let rate = 0;
        if (times.length >= 2) {
          const windowSeconds = 5; // 5 second window
          const lastTime = new Date(times[times.length - 1]).getTime();
          const windowStart = lastTime - windowSeconds * 1000;

          // Find points within the window (last 5 seconds)
          const windowValues = [];
          const windowTimes = [];
          for (let i = times.length - 1; i >= 0; i--) {
            const pointTime = new Date(times[i]).getTime();
            if (pointTime >= windowStart) {
              windowValues.unshift(values[i]);
              windowTimes.unshift(times[i]);
            } else {
              break; // Points are in chronological order
            }
          }

          if (windowValues.length >= 2) {
            const windowSum = windowValues.reduce((a, b) => a + b, 0);
            const firstTime = new Date(windowTimes[0]).getTime();
            const lastTimeInWindow = new Date(windowTimes[windowTimes.length - 1]).getTime();
            const timeDiff = (lastTimeInWindow - firstTime) / 1000;

            if (timeDiff > 0) {
              rate = windowSum / Math.max(timeDiff, MIN_HTTP_REQ_RATE_WINDOW_SEC);
            } else if (windowValues.length > 0) {
              // If all points have same timestamp, use count / window size
              rate = windowSum / windowSeconds;
            }
          } else if (times.length >= 2) {
            // Fallback: use last 2 points for immediate rate
            const last2Values = values.slice(-2);
            const last2Times = times.slice(-2);
            const last2Sum = last2Values.reduce((a, b) => a + b, 0);
            const t1 = new Date(last2Times[0]).getTime();
            const t2 = new Date(last2Times[1]).getTime();
            const timeDiff = (t2 - t1) / 1000;
            if (timeDiff > 0 && timeDiff <= 10) {
              rate = last2Sum / Math.max(timeDiff, MIN_HTTP_REQ_RATE_WINDOW_SEC);
            } else if (times.length >= 2) {
              // Final fallback: use all data
              const firstTime = new Date(times[0]).getTime();
              const lastTime = new Date(times[times.length - 1]).getTime();
              const totalTimeDiff = (lastTime - firstTime) / 1000;
              if (totalTimeDiff > 0) {
                rate = totalCount / Math.max(totalTimeDiff, MIN_HTTP_REQ_RATE_WINDOW_SEC);
              }
            }
          }
        }

        aggregated[metricName] = {
          count: totalCount,
          rate,
        };
      } else {
        // For data_received and data_sent, each Point has the size of one request/response
        // Total is sum of all values, rate is sum per second
        const sum = values.reduce((a, b) => a + b, 0);

        let rate = 0;
        if (times.length >= 2) {
          const firstTime = new Date(times[0]).getTime();
          const lastTime = new Date(times[times.length - 1]).getTime();
          const timeDiff = (lastTime - firstTime) / 1000;

          if (timeDiff > 0) {
            rate = sum / timeDiff; // Bytes per second
          } else {
            // Use recent window
            const recentWindow = Math.min(10, times.length);
            if (recentWindow >= 2) {
              const recentTimes = times.slice(-recentWindow);
              const recentValues = values.slice(-recentWindow);
              const recentSum = recentValues.reduce((a, b) => a + b, 0);

              const t1 = new Date(recentTimes[0]).getTime();
              const t2 = new Date(recentTimes[recentTimes.length - 1]).getTime();
              const recentTimeDiff = (t2 - t1) / 1000;
              if (recentTimeDiff > 0) {
                rate = recentSum / recentTimeDiff;
              }
            }
          }
        }

        aggregated[metricName] = {
          count: sum, // Total bytes
          rate, // Bytes per second
        };
      }
    } else if (baseMetricName === 'http_req_failed') {
      // For http_req_failed metric, value=0 means success, value=1 means failure
      // Calculate failure rate: (failed requests / total requests) * 100
      const totalRequests = values.length;
      const failedRequests = values.filter((v) => v === 1).length;
      const failureRate = totalRequests > 0 ? failedRequests / totalRequests : 0;

      aggregated[metricName] = {
        count: failedRequests, // Number of failed requests
        rate: failureRate, // Failure rate as decimal (0.0 to 1.0)
      };
    } else if (baseMetricName === 'checks') {
      // For checks metric, value=0 means failed, value=1 means passed
      // Calculate total checks, passed checks, and failed checks
      const totalChecks = values.length;
      const passedChecks = values.filter((v) => v === 1).length;
      const failedChecks = values.filter((v) => v === 0).length;
      const passRate = totalChecks > 0 ? passedChecks / totalChecks : 0;
      const failRate = totalChecks > 0 ? failedChecks / totalChecks : 0;

      aggregated[metricName] = {
        count: totalChecks,
        passed: passedChecks,
        failed: failedChecks,
        passRate,
        failRate,
      };
    } else {
      // For non-counter metrics (like duration), calculate statistics
      const sum = values.reduce((a, b) => a + b, 0);
      const min = Math.min(...values);
      const max = Math.max(...values);

      // For duration metrics, calculate percentiles
      let percentiles = {};
      if (baseMetricName.includes('duration') || baseMetricName.includes('_duration')) {
        const sortedValues = [...values].sort((a, b) => a - b);
        percentiles = {
          p50: calculatePercentile(sortedValues, 50),
          p95: calculatePercentile(sortedValues, 95),
          p99: calculatePercentile(sortedValues, 99),
        };
      }

      aggregated[metricName] = {
        count,
        avg: sum / count,
        min: min === Infinity ? 0 : min,
        max: max === -Infinity ? 0 : max,
        // Add percentiles for duration metrics
        ...(Object.keys(percentiles).length > 0 ? { values: percentiles } : {}),
      };

      // For http_req_duration, also calculate distribution
      if (baseMetricName === 'http_req_duration') {
        const distribution = calculateResponseTimeDistribution(values);
        aggregated[metricName].distribution = distribution;
      }
    }
  }

  // Attach failure details (status codes + error messages per URL)
  if (Object.keys(failureInfo).length > 0) {
    aggregated.failure_details = failureInfo;
  }

  // Build per-URL stats from tagged metric keys
  const urlStats = {};
  for (const key of Object.keys(aggregated)) {
    const match = key.match(/^(.+)__url__(.+)$/);
    if (match) {
      const metricBase = match[1];
      const urlName = match[2];
      if (!urlStats[urlName]) {
        urlStats[urlName] = {};
      }
      urlStats[urlName][metricBase] = aggregated[key];
      delete aggregated[key];
    }
  }
  if (Object.keys(urlStats).length > 0) {
    aggregated.url_stats = urlStats;
  }

  return aggregated;
}
