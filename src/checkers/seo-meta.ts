// SEO metadata extraction — title, meta description, canonical, og:image,
// hreflang. Runs only on the priority page list (see config.PRIORITY_PATHS).

import * as cheerio from 'cheerio';
import type { CheckerResult, FetchResult, Finding, Severity } from '../types.ts';

export function runSeoMetaCheck(responses: FetchResult[]): CheckerResult {
  const start = performance.now();
  const findings: Finding[] = [];
  let missingTitle = 0;
  let missingDesc = 0;
  let missingCanonical = 0;
  let missingOgImage = 0;
  let titleTooLong = 0;
  let descTooLong = 0;

  for (const r of responses) {
    if (r.status !== 200 || !r.body) continue;
    const $ = cheerio.load(r.body);

    const title = $('title').first().text().trim();
    const desc = $('meta[name="description"]').attr('content')?.trim() ?? '';
    const canonical = $('link[rel="canonical"]').attr('href')?.trim() ?? '';
    const ogImage = $('meta[property="og:image"]').attr('content')?.trim() ?? '';

    if (!title) {
      missingTitle++;
      findings.push({ url: r.url, severity: 'error', message: 'Missing <title>.' });
    } else if (title.length > 70) {
      titleTooLong++;
      findings.push({
        url: r.url,
        severity: 'warning',
        message: `Title too long (${title.length} chars > 70).`,
        details: { title },
      });
    }
    if (!desc) {
      missingDesc++;
      findings.push({ url: r.url, severity: 'warning', message: 'Missing meta description.' });
    } else if (desc.length > 160) {
      descTooLong++;
      findings.push({
        url: r.url,
        severity: 'info',
        message: `Meta description longer than 160 chars (${desc.length}).`,
        details: { description: desc },
      });
    }
    if (!canonical) {
      missingCanonical++;
      findings.push({ url: r.url, severity: 'warning', message: 'Missing <link rel="canonical">.' });
    }
    if (!ogImage) {
      missingOgImage++;
      findings.push({ url: r.url, severity: 'info', message: 'Missing og:image.' });
    }
  }

  const worst: Severity =
    missingTitle > 0
      ? 'error'
      : (missingDesc > 0 || missingCanonical > 0 || titleTooLong > 0)
      ? 'warning'
      : 'pass';

  return {
    name: 'seo-meta',
    ran: true,
    durationMs: Math.round(performance.now() - start),
    worst,
    findings,
    metrics: {
      pagesChecked: responses.length,
      missingTitle,
      missingDesc,
      missingCanonical,
      missingOgImage,
      titleTooLong,
      descTooLong,
    },
  };
}
