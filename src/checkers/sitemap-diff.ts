// Compare the live sitemap URL set against the committed reference snapshot.
// THIS IS THE CORE SEO-PROTECTION CHECK: any URL present in the snapshot but
// missing from the live site is a page Google still has indexed that now 404s.
//
// Host normalization
// ──────────────────
// The reference snapshot and the current sitemap may use different hostnames
// for the same logical site (e.g. reference captured from www.plexicus.ai
// while the live Astro build still emits new-web.plexicus.ai). To avoid
// 100%-disjoint set comparison in that case, we compare by PATHNAME, not
// full URL. URLs on a different apex domain — or on a separate-app subdomain
// like app.plexicus.ai — are excluded from comparison entirely (they aren't
// part of the marketing-site SEO surface we monitor).

import { readFile } from 'node:fs/promises';
import { DEFAULT_TARGET, REFERENCE_URLS_PATH } from '../config.ts';
import type { CheckerResult, Finding, Severity } from '../types.ts';

/** Treat www / new-web / staging / preview as the same site. */
function stripStagingPrefix(host: string): string {
  return host.replace(/^(www|new-web|staging|preview)\./, '');
}

/**
 * Returns the pathname for URLs on the target site, or null for URLs that
 * shouldn't participate in the diff (off-apex, separate-app subdomains, or
 * unparseable).
 */
function comparisonKey(rawUrl: string, target: URL): string | null {
  let u: URL;
  try { u = new URL(rawUrl); } catch { return null; }
  if (stripStagingPrefix(u.hostname) !== stripStagingPrefix(target.hostname)) return null;
  if (u.hostname.startsWith('app.') || u.hostname.startsWith('docs.') || u.hostname.startsWith('api.')) return null;
  return u.pathname;
}

export async function runSitemapDiff(currentUrls: string[], target: string = DEFAULT_TARGET): Promise<CheckerResult> {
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

  const targetUrl = new URL(target);
  const referenceUrls = referenceText
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#'));

  // Build path → original-URL maps. Path is the comparison key; original URL
  // is preserved so findings still point at the actual indexed location.
  const refByPath = new Map<string, string>();
  const curByPath = new Map<string, string>();
  let refOffSite = 0;
  let curOffSite = 0;
  for (const u of referenceUrls) {
    const k = comparisonKey(u, targetUrl);
    if (k === null) { refOffSite++; continue; }
    if (!refByPath.has(k)) refByPath.set(k, u);
  }
  for (const u of currentUrls) {
    const k = comparisonKey(u, targetUrl);
    if (k === null) { curOffSite++; continue; }
    if (!curByPath.has(k)) curByPath.set(k, u);
  }

  const missingPaths: string[] = [];
  const addedPaths: string[] = [];
  for (const p of refByPath.keys()) if (!curByPath.has(p)) missingPaths.push(p);
  for (const p of curByPath.keys()) if (!refByPath.has(p)) addedPaths.push(p);
  const kept = [...refByPath.keys()].filter((p) => curByPath.has(p)).length;
  missingPaths.sort();
  addedPaths.sort();

  const findings: Finding[] = [];
  for (const p of missingPaths) {
    findings.push({
      url: refByPath.get(p)!,
      severity: 'error',
      message: 'URL present in reference snapshot but missing from current sitemap — risk: existing SEO equity, inbound links, or Google-indexed page now 404s.',
      details: { kind: 'missing-from-live', path: p },
    });
  }
  // Added URLs are NOT a problem — just informational.
  for (const p of addedPaths) {
    findings.push({
      url: curByPath.get(p)!,
      severity: 'info',
      message: 'New URL added since reference snapshot.',
      details: { kind: 'added-since-reference', path: p },
    });
  }

  const worst: Severity = missingPaths.length > 0 ? 'error' : 'pass';

  return {
    name: 'sitemap-diff',
    ran: true,
    durationMs: Math.round(performance.now() - start),
    worst,
    findings,
    metrics: {
      referenceTotal: refByPath.size,
      currentTotal: curByPath.size,
      kept,
      missing: missingPaths.length,
      added: addedPaths.length,
      referenceSkippedOffSite: refOffSite,
      currentSkippedOffSite: curOffSite,
    },
  };
}
