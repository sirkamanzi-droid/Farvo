import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const base = (__ENV.TARGET_URL || '').replace(/\/$/, '');
const maxVus = Number(__ENV.MAX_VUS || 5);
const pageDuration = new Trend('page_response_time');
const requestFailures = new Rate('request_failures');

if (!base || !/^https:\/\/[a-z0-9.-]+\.vercel\.app$/i.test(base)) {
  throw new Error('Set TARGET_URL to an HTTPS Vercel preview deployment URL.');
}
if (base === 'https://omulimiapp.vercel.app') {
  throw new Error('Production target is blocked. Use a preview deployment.');
}
if (![1, 2, 5, 10].includes(maxVus)) {
  throw new Error('MAX_VUS must be 1, 2, 5, or 10.');
}

export const options = {
  stages: [
    { duration: '20s', target: Math.max(1, Math.ceil(maxVus / 2)) },
    { duration: '40s', target: maxVus },
    { duration: '20s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<2000'],
    request_failures: ['rate<0.01'],
  },
};

export default function () {
  const response = http.get(base + '/', {
    headers: { 'User-Agent': 'OmulimiPreviewCapacityTest/1.0' },
    tags: { route: 'homepage' },
  });
  pageDuration.add(response.timings.duration);
  const ok = check(response, {
    'homepage returns 2xx': (r) => r.status >= 200 && r.status < 300,
    'homepage returns HTML': (r) => (r.headers['Content-Type'] || '').includes('text/html'),
  });
  requestFailures.add(!ok);
  sleep(1);
}
