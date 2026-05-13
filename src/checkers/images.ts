// Image alt-text coverage on the priority pages.

import * as cheerio from 'cheerio';
import type { CheckerResult, FetchResult, Finding, Severity } from '../types.ts';

export function runImagesCheck(responses: FetchResult[]): CheckerResult {
  const start = performance.now();
  const findings: Finding[] = [];
  let totalImages = 0;
  let missingAlt = 0;

  for (const r of responses) {
    if (r.status !== 200 || !r.body) continue;
    const $ = cheerio.load(r.body);
    const imgs = $('img').toArray();
    totalImages += imgs.length;
    const withoutAlt: string[] = [];
    for (const img of imgs) {
      const $img = $(img);
      // Empty alt="" is intentional for decorative — flag only when omitted entirely.
      if (typeof $img.attr('alt') !== 'string') {
        withoutAlt.push($img.attr('src') ?? '(no src)');
      }
    }
    if (withoutAlt.length > 0) {
      missingAlt += withoutAlt.length;
      findings.push({
        url: r.url,
        severity: 'warning',
        message: `${withoutAlt.length} image(s) without alt attribute.`,
        details: { sources: withoutAlt.slice(0, 10) },
      });
    }
  }

  const worst: Severity = missingAlt > 0 ? 'warning' : 'pass';

  return {
    name: 'images',
    ran: true,
    durationMs: Math.round(performance.now() - start),
    worst,
    findings,
    metrics: { pagesChecked: responses.length, totalImages, missingAlt },
  };
}
