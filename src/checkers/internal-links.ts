// Extract internal href targets from priority pages and verify each one
// returns 200. Catches broken in-site navigation that the sitemap diff
// alone would miss (e.g. a footer link that points at a route nobody
// ever generated).

import * as cheerio from 'cheerio';
import { fetchMany } from '../crawler.ts';
import type { CheckerResult, FetchResult, Finding, Severity } from '../types.ts';

export async function runInternalLinksCheck(
  responses: FetchResult[],
  origin: string,
): Promise<CheckerResult> {
  const start = performance.now();
  const findings: Finding[] = [];

  const linkSources = new Map<string, Set<string>>(); // url -> set of pages that link to it
  for (const r of responses) {
    if (r.status !== 200 || !r.body) continue;
    const $ = cheerio.load(r.body);
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href) return;
      // Skip anchors, mailto, tel, javascript.
      if (href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) return;
      let abs: string;
      try {
        abs = new URL(href, r.url).toString();
      } catch { return; }
      // Internal only.
      if (!abs.startsWith(origin)) return;
      // Strip trailing #fragment.
      const stripped = abs.split('#')[0]!;
      const set = linkSources.get(stripped) ?? new Set();
      set.add(r.url);
      linkSources.set(stripped, set);
    });
  }

  const urls = [...linkSources.keys()];
  const checks = await fetchMany(urls, { method: 'GET' });
  let broken = 0;
  for (const c of checks) {
    if (c.status === 0 || c.status >= 400) {
      broken++;
      const sources = [...(linkSources.get(c.url) ?? [])];
      findings.push({
        url: c.url,
        severity: 'error',
        message: `Internal link broken (${c.status || 'no response'}).`,
        details: { linkedFrom: sources.slice(0, 5) },
      });
    }
  }

  const worst: Severity = broken > 0 ? 'error' : 'pass';

  return {
    name: 'internal-links',
    ran: true,
    durationMs: Math.round(performance.now() - start),
    worst,
    findings,
    metrics: { uniqueInternalLinks: urls.length, broken },
  };
}
