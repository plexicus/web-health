// HTTP status check — runs on every URL in the sitemap. Also captures
// response time per URL so we can flag slow pages in the same pass.

import { fetchMany } from '../crawler.ts';
import { SLOW_THRESHOLD_MS } from '../config.ts';
import type { CheckerResult, FetchResult, Finding, Severity } from '../types.ts';

export async function runStatusCheck(urls: string[]): Promise<CheckerResult & { responses: FetchResult[] }> {
  const start = performance.now();
  const responses = await fetchMany(urls, { method: 'GET' });

  const findings: Finding[] = [];
  let ok = 0;
  let redirected = 0;
  let slow = 0;
  let fail = 0;

  for (const r of responses) {
    if (r.error || r.status === 0) {
      fail++;
      findings.push({
        url: r.url,
        severity: 'error',
        message: `Request failed: ${r.error ?? 'unknown'}`,
        details: { durationMs: r.durationMs },
      });
      continue;
    }
    if (r.status >= 500) {
      fail++;
      findings.push({
        url: r.url,
        severity: 'error',
        message: `Server error ${r.status}`,
        details: { status: r.status, durationMs: r.durationMs },
      });
      continue;
    }
    if (r.status === 404 || r.status === 410) {
      fail++;
      findings.push({
        url: r.url,
        severity: 'error',
        message: `Page not found (${r.status})`,
        details: { status: r.status },
      });
      continue;
    }
    if (r.status >= 400) {
      fail++;
      findings.push({
        url: r.url,
        severity: 'error',
        message: `Client error ${r.status}`,
        details: { status: r.status },
      });
      continue;
    }
    if (r.redirectChain.length > 0) redirected++;

    if (r.durationMs > SLOW_THRESHOLD_MS) {
      slow++;
      findings.push({
        url: r.url,
        severity: 'warning',
        message: `Slow response (${r.durationMs}ms > ${SLOW_THRESHOLD_MS}ms)`,
        details: { durationMs: r.durationMs },
      });
    }
    if (r.status >= 200 && r.status < 400) ok++;
  }

  const worst: Severity =
    fail > 0 ? 'error' : slow > 0 ? 'warning' : 'pass';

  return {
    name: 'status',
    ran: true,
    durationMs: Math.round(performance.now() - start),
    worst,
    findings,
    metrics: {
      total: responses.length,
      ok,
      redirected,
      slow,
      failed: fail,
      avgMs: Math.round(
        responses.reduce((s, r) => s + r.durationMs, 0) / Math.max(responses.length, 1),
      ),
    },
    responses,
  };
}
