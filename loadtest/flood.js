// Flood: one client sends far more than the limit allows, with the rate limits on (D27, D30).
// Expect the first 60 requests a minute to pass and the rest to get a fast 429.
import http from 'k6/http'
import { check } from 'k6'
import { Counter } from 'k6/metrics'

const BASE = __ENV.BASE || 'http://localhost:8080'
const passed = new Counter('passed')
const refused = new Counter('refused')

export const options = {
  scenarios: {
    flood: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 20),
      timeUnit: '1s',
      duration: '30s',
      preAllocatedVUs: 40,
      maxVUs: 80,
    },
  },
  // Sub-metrics, so the summary has the latency of passed and refused requests apart.
  thresholds: {
    'http_req_duration{status:200}': ['p(95)<5000'],
    'http_req_duration{status:429}': ['p(95)<5000'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
}

export default function () {
  const res = http.get(`${BASE}/api/v1/repos`, {
    tags: { endpoint: 'repos' },
    responseCallback: http.expectedStatuses(200, 429),
  })
  if (res.status === 200) passed.add(1)
  if (res.status === 429) refused.add(1)
  check(res, {
    'allowed or refused, nothing else': (r) => r.status === 200 || r.status === 429,
    'a refusal says when to retry': (r) => r.status !== 429 || r.headers['Retry-After'] !== undefined,
  })
}

export function handleSummary(data) {
  return { [`${__ENV.OUT || '/loadtest/results'}/flood.json`]: JSON.stringify(data, null, 1) }
}
