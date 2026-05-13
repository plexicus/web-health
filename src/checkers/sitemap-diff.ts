// Compare the live sitemap URL set against the committed reference snapshot.
// THIS IS THE CORE SEO-PROTECTION CHECK: any URL present in the snapshot but
// missing from the live site is a page Google still has indexed that now 404s.

import { readFile } from 'node:fs/promises';
import { REFERENCE_URLS_PATH } from '../config.ts';
import type { CheckerResult, Finding, Severity } from '../types.ts';

export async function runSitemapDiff(currentUrls: string[]): Promise<CheckerResult> {
  const start = performance.now();
  let referenceText = '';
  try {
    referenceText = await readFile(REFERENCE_URLS_PATH, 'utf-8');
  } catch {
    return {
      name: 'sitemap-diff',
      ran: false,
      durationMs: 0,
      worst: 'info',
      findings: [],
      metrics: { note: `No reference snapshot found at ${REFERENCE_URLS_PATH}. Run \`bun run snapshot\` first.` },
    };
  }

  const reference = new Set(
    referenceText
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('#')),
  );
  const current = new Set(currentUrls);

  const missing = [...reference].filter((u) => !current.has(u)).sort();
  const added = [...current].filter((u) => !reference.has(u)).sort();
  const kept = [...reference].filter((u) => current.has(u)).length;

  const findings: Finding[] = [];

  for (const url of missing) {
    findings.push({
      url,
      severity: 'error',
      message: 'URL present in reference snapshot but missing from current sitemap — risk: existing SEO equity, inbound links, or Google-indexed page now 404s.',
      details: { kind: 'missing-from-live' },
    });
  }
  // Added URLs are NOT a problem — just informational.
  for (const url of added) {
    findings.push({
      url,
      severity: 'info',
      message: 'New URL added since reference snapshot.',
      details: { kind: 'added-since-reference' },
    });
  }

  const worst: Severity = missing.length > 0 ? 'error' : 'pass';

  return {
    name: 'sitemap-diff',
    ran: true,
    durationMs: Math.round(performance.now() - start),
    worst,
    findings,
    metrics: {
      referenceTotal: reference.size,
      currentTotal: current.size,
      kept,
      missing: missing.length,
      added: added.length,
    },
  };
}
