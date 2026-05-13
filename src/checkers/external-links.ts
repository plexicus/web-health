// HEAD-check every external href found on priority pages. Treat 4xx/5xx as
// warnings (we don't own those domains) and connection failures as info.

import * as cheerio from 'cheerio';
import { fetchMany } from '../crawler.ts';
import type { CheckerResult, FetchResult, Finding, Severity } from '../types.ts';

export async function runExternalLinksCheck(
  responses: FetchResult[],
  origin: string,
): Promise<CheckerResult> {
  const start = performance.now();
  const findings: Finding[] = [];

  const linkSources = new Map<string, Set<string>>();
  for (const r of responses) {
    if (r.status !== 200 || !r.body) continue;
    const $ = cheerio.load(r.body);
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href) return;
      if (href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) return;
      let abs: string;
      try {
        abs = new URL(href, r.url).toString();
      } catch { return; }
      if (abs.startsWith(origin)) return; // internal — handled by other checker
      const stripped = abs.split('#')[0]!;
      const set = linkSources.get(stripped) ?? new Set();
      set.add(r.url);
      linkSources.set(stripped, set);
    });
  }

  const urls = [...linkSources.keys()];
  const checks = await fetchMany(urls, { method: 'HEAD' });

  let broken = 0;
  for (const c of checks) {
    const sources = [...(linkSources.get(c.url) ?? [])];
    if (c.status === 0) {
      // Can't reach (DNS / TLS / timeout) — softer than 4xx since it could be transient.
      findings.push({
        url: c.url,
        severity: 'info',
        message: `External link unreachable (${c.error ?? 'no response'}).`,
        details: { linkedFrom: sources.slice(0, 5) },
      });
      continue;
    }
    if (c.status >= 400) {
      broken++;
      findings.push({
        url: c.url,
        severity: 'warning',
        message: `External link returns ${c.status}.`,
        details: { linkedFrom: sources.slice(0, 5), status: c.status },
      });
    }
  }

  const worst: Severity = broken > 0 ? 'warning' : 'pass';

  return {
    name: 'external-links',
    ran: true,
    durationMs: Math.round(performance.now() - start),
    worst,
    findings,
    metrics: { uniqueExternalLinks: urls.length, broken },
  };
}
