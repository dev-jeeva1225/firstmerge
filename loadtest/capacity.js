// Capacity: what one API instance serves with the rate limits off (D30).
// Mix of the public catalogue endpoints (real SQL over 60 repos and their issues) and liveness.
import http from 'k6/http'
import { check } from 'k6'

const BASE = __ENV.BASE || 'http://localhost:8080'
const PEAK = Number(__ENV.PEAK || 20)

export const options = {
  scenarios: {
    ramp: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '20s', target: Math.ceil(PEAK / 4) },
        { duration: '40s', target: Math.ceil(PEAK / 4) },
        { duration: '20s', target: PEAK },
        { duration: '40s', target: PEAK },
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  // Recorded, not enforced: the run reports what it measured either way.
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{endpoint:issues}': ['p(95)<1000'],
    'http_req_duration{endpoint:repos}': ['p(95)<1000'],
    'http_req_duration{endpoint:livez}': ['p(95)<1000'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
}

const STACKS = ['Java', 'Python', 'TypeScript', 'React', 'Spring Boot', 'FastAPI']

export default function () {
  const roll = Math.random()
  let res
  if (roll < 0.45) {
    res = http.get(`${BASE}/api/v1/issues?limit=50`, { tags: { endpoint: 'issues' } })
  } else if (roll < 0.65) {
    const stack = encodeURIComponent(STACKS[Math.floor(Math.random() * STACKS.length)])
    res = http.get(`${BASE}/api/v1/issues?limit=50&stack=${stack}`, { tags: { endpoint: 'issues' } })
  } else if (roll < 0.9) {
    res = http.get(`${BASE}/api/v1/repos`, { tags: { endpoint: 'repos' } })
  } else {
    res = http.get(`${BASE}/livez`, { tags: { endpoint: 'livez' } })
  }
  check(res, { 'status 200': (r) => r.status === 200 })
}

export function handleSummary(data) {
  return { [`${__ENV.OUT || '/loadtest/results'}/capacity.json`]: JSON.stringify(data, null, 1) }
}
