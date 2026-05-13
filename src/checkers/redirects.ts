// Redirect-chain audit. Long chains hurt crawl budget; self-loops break the
// site entirely. Reuses status-check responses — does not re-fetch.

import { MAX_REDIRECT_HOPS } from '../config.ts';
import type { CheckerResult, FetchResult, Finding, Severity } from '../types.ts';

export function runRedirectsCheck(responses: FetchResult[]): CheckerResult {
  const start = performance.now();
  const findings: Finding[] = [];
  let total = 0;
  let long = 0;
  let loop = 0;

  for (const r of responses) {
    if (r.redirectChain.length === 0) continue;
    total++;

    // Loop detection: any URL appears more than once in the chain.
    const seen = new Set<string>([r.url]);
    let foundLoop = false;
    for (const hop of r.redirectChain) {
      if (seen.has(hop.to)) {
        foundLoop = true;
        break;
      }
      seen.add(hop.to);
    }

    if (foundLoop) {
      loop++;
      findings.push({
        url: r.url,
        severity: 'error',
        message: `Redirect loop detected (${r.redirectChain.length} hops, repeats a URL).`,
        details: { chain: r.redirectChain },
      });
      continue;
    }

    if (r.redirectChain.length > MAX_REDIRECT_HOPS) {
      long++;
      findings.push({
        url: r.url,
        severity: 'warning',
        message: `Long redirect chain (${r.redirectChain.length} hops; threshold ${MAX_REDIRECT_HOPS}).`,
        details: { chain: r.redirectChain },
      });
    }
  }

  const worst: Severity =
    loop > 0 ? 'error' : long > 0 ? 'warning' : 'pass';

  return {
    name: 'redirects',
    ran: true,
    durationMs: Math.round(performance.now() - start),
    worst,
    findings,
    metrics: { totalRedirected: total, longChains: long, loops: loop },
  };
}
