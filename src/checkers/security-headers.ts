// Presence check for the security headers Google + browsers care about.
// We only check the homepage response — these headers are usually set
// uniformly by the host (GitHub Pages, Cloudflare, etc.).

import { REQUIRED_SECURITY_HEADERS } from '../config.ts';
import type { CheckerResult, FetchResult, Finding, Severity } from '../types.ts';

export function runSecurityHeadersCheck(homepageResponse: FetchResult | undefined): CheckerResult {
  const start = performance.now();
  const findings: Finding[] = [];

  if (!homepageResponse || homepageResponse.status !== 200) {
    return {
      name: 'security-headers',
      ran: false,
      durationMs: 0,
      worst: 'info',
      findings: [],
      metrics: { note: 'Homepage unreachable; skipped.' },
    };
  }

  const present = new Set(Object.keys(homepageResponse.headers).map((h) => h.toLowerCase()));
  let missing = 0;
  for (const h of REQUIRED_SECURITY_HEADERS) {
    if (!present.has(h)) {
      missing++;
      findings.push({
        url: homepageResponse.url,
        severity: 'warning',
        message: `Missing security header: ${h}`,
      });
    }
  }

  const worst: Severity = missing > 0 ? 'warning' : 'pass';

  return {
    name: 'security-headers',
    ran: true,
    durationMs: Math.round(performance.now() - start),
    worst,
    findings,
    metrics: {
      checked: REQUIRED_SECURITY_HEADERS.length,
      present: REQUIRED_SECURITY_HEADERS.length - missing,
      missing,
    },
  };
}
