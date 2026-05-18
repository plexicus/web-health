#!/usr/bin/env bun
// Entry point. Two commands:
//   web-health snapshot                  — refresh reference/ from a live URL
//   web-health check [--target=URL] ...  — run all (or selected) checkers
//
// Exit code is 0 if the worst severity across all ran checkers is ≤ warning,
// 1 if any checker reports `error`. GH Actions reads this exit code.

import { Command } from 'commander';
import chalk from 'chalk';
import { writeFile, mkdir } from 'node:fs/promises';

import {
  DEFAULT_TARGET,
  SITEMAP_INDEX_PATH,
  PRIORITY_PATHS,
  REFERENCE_SITEMAP_PATH,
  REFERENCE_URLS_PATH,
} from './config.ts';
import { fetchSitemapXml, expandSitemapIndex } from './sitemap.ts';
import { fetchMany } from './crawler.ts';
import { runStatusCheck } from './checkers/status.ts';
import { runSitemapDiff } from './checkers/sitemap-diff.ts';
import { runRedirectsCheck } from './checkers/redirects.ts';
import { runSeoMetaCheck } from './checkers/seo-meta.ts';
import { runImagesCheck } from './checkers/images.ts';
import { runInternalLinksCheck } from './checkers/internal-links.ts';
import { runExternalLinksCheck } from './checkers/external-links.ts';
import { runSecurityHeadersCheck } from './checkers/security-headers.ts';
import { runAccessibilityCheck } from './checkers/accessibility.ts';

import { printReport } from './reporter/console.ts';
import { toMarkdown } from './reporter/markdown.ts';
import { writeJsonReport } from './reporter/json.ts';
import type { CheckerResult, HealthReport, Severity } from './types.ts';

const ALL_CHECKERS = [
  'status', 'sitemap-diff', 'redirects', 'seo-meta', 'images',
  'internal-links', 'external-links', 'security-headers', 'accessibility',
] as const;

const program = new Command()
  .name('web-health')
  .description('Continuous health + SEO regression monitor for plexicus.ai.')
  .version('0.1.0');

program
  .command('snapshot')
  .description('Refresh the reference sitemap snapshot from a live URL.')
  .option('-t, --target <url>', 'Target host (default: production plexicus.ai)', DEFAULT_TARGET)
  .action(async (opts) => {
    const target = stripTrailingSlash(opts.target);
    const sitemapUrl = target + SITEMAP_INDEX_PATH;
    console.log(chalk.bold(`Fetching ${sitemapUrl}…`));
    const xml = await fetchSitemapXml(sitemapUrl);
    const urls = await expandSitemapIndex(xml);
    await mkdir('reference', { recursive: true });
    await writeFile(REFERENCE_SITEMAP_PATH, xml, 'utf-8');
    await writeFile(
      REFERENCE_URLS_PATH,
      `# Reference URL snapshot — captured ${new Date().toISOString()}\n# Source: ${sitemapUrl}\n# Total: ${urls.length}\n${urls.join('\n')}\n`,
      'utf-8',
    );
    console.log(chalk.green(`✓ ${urls.length} URLs snapshotted to ${REFERENCE_URLS_PATH}`));
  });

program
  .command('check')
  .description('Run all health checks against a target URL.')
  .option('-t, --target <url>', 'Target host', DEFAULT_TARGET)
  .option('--only <names>', `Comma-separated subset: ${ALL_CHECKERS.join(',')}`)
  .option('--skip <names>', 'Comma-separated checkers to skip')
  .option('--with-a11y', 'Include Playwright + axe accessibility scan (slow)', false)
  .option('--json-out <path>', 'Write JSON report to this path', `reports/${new Date().toISOString().split('T')[0]}.json`)
  .option('--md-out <path>', 'Write Markdown report to this path')
  .action(async (opts) => {
    const target = stripTrailingSlash(opts.target);
    const start = performance.now();
    const want = pickCheckers(opts.only, opts.skip, opts.withA11y);

    console.log(chalk.bold(`Checking ${target}…`));
    console.log(chalk.gray(`Running: ${want.join(', ')}`));

    // Phase 1 — sitemap fetch (always needed).
    const sitemapUrl = target + SITEMAP_INDEX_PATH;
    const sitemapXml = await fetchSitemapXml(sitemapUrl).catch((e) => {
      console.error(chalk.red(`Failed to load sitemap from ${sitemapUrl}: ${e.message}`));
      process.exit(2);
    });
    const rawUrls = await expandSitemapIndex(sitemapXml);

    // The site's sitemap may announce URLs with a DIFFERENT hostname than
    // the one we're testing (e.g. it sets `site: 'https://new-web.plexicus.ai'`
    // in astro.config.mjs even though traffic flows through www.plexicus.ai).
    // Normalize every URL to the target host before running downstream
    // checks — this ensures `status`, `redirects`, and `security-headers`
    // all hit the actual production host, AND it makes `sitemap-diff`
    // comparable against the reference snapshot.
    //
    // URLs on unrelated subdomains (app.plexicus.ai, blog.plexicus.ai, etc.)
    // are dropped — they're separate applications, not part of the
    // marketing-site SEO surface this tool monitors.
    const targetUrl = new URL(target);
    const allUrls = rawUrls
      .map((u) => normalizeToTarget(u, targetUrl))
      .filter((u): u is string => u !== null);
    const dropped = rawUrls.length - allUrls.length;
    console.log(chalk.gray(`Sitemap: ${allUrls.length} URLs${dropped ? ` (dropped ${dropped} off-site)` : ''}.`));

    // Phase 2 — status check on every sitemap URL. Most subsequent checkers
    // reuse these responses to avoid re-fetching.
    let statusResult: Awaited<ReturnType<typeof runStatusCheck>> | null = null;
    if (want.includes('status')) {
      console.log(chalk.gray(`→ status (${allUrls.length} URLs)…`));
      statusResult = await runStatusCheck(allUrls);
    }

    // Pre-fetch priority page bodies for the deep checkers.
    const priorityUrls = PRIORITY_PATHS.map((p) => target + p);
    const needsPriorityHtml =
      want.includes('seo-meta') ||
      want.includes('images') ||
      want.includes('internal-links') ||
      want.includes('external-links');
    let priorityResponses: Awaited<ReturnType<typeof fetchMany>> = [];
    if (needsPriorityHtml) {
      console.log(chalk.gray(`→ priority pages (${priorityUrls.length})…`));
      priorityResponses = await fetchMany(priorityUrls, { method: 'GET' });
    }

    const results: CheckerResult[] = [];
    if (statusResult) results.push(omitResponses(statusResult));

    if (want.includes('sitemap-diff')) {
      console.log(chalk.gray('→ sitemap-diff…'));
      results.push(await runSitemapDiff(allUrls, target));
    }
    if (want.includes('redirects') && statusResult) {
      console.log(chalk.gray('→ redirects…'));
      results.push(runRedirectsCheck(statusResult.responses));
    }
    if (want.includes('seo-meta')) {
      console.log(chalk.gray('→ seo-meta…'));
      results.push(runSeoMetaCheck(priorityResponses));
    }
    if (want.includes('images')) {
      console.log(chalk.gray('→ images…'));
      results.push(runImagesCheck(priorityResponses));
    }
    if (want.includes('internal-links')) {
      console.log(chalk.gray('→ internal-links…'));
      results.push(await runInternalLinksCheck(priorityResponses, target));
    }
    if (want.includes('external-links')) {
      console.log(chalk.gray('→ external-links…'));
      results.push(await runExternalLinksCheck(priorityResponses, target));
    }
    if (want.includes('security-headers')) {
      console.log(chalk.gray('→ security-headers…'));
      // Find the homepage by pathname rather than full-URL prefix match.
      // After Phase 1's URL normalization all URLs already use the target
      // host, but the find-by-pathname approach is also robust against
      // protocol differences (http vs https) and trailing-slash variants.
      const homepage = (statusResult?.responses ?? priorityResponses).find((r) => {
        try { return new URL(r.url).pathname === '/'; } catch { return false; }
      });
      results.push(runSecurityHeadersCheck(homepage));
    }
    if (want.includes('accessibility')) {
      console.log(chalk.gray('→ accessibility (Playwright + axe — this is slow)…'));
      results.push(await runAccessibilityCheck(priorityUrls));
    }

    const worst = aggregateWorst(results.map((r) => r.worst));
    const report: HealthReport = {
      generatedAt: new Date().toISOString(),
      target,
      reference: REFERENCE_URLS_PATH,
      durationSec: Math.round((performance.now() - start) / 1000),
      worst,
      totalUrls: allUrls.length,
      checkers: results,
    };

    printReport(report);

    if (opts.jsonOut) {
      await writeJsonReport(report, opts.jsonOut);
      console.log(chalk.gray(`JSON written to ${opts.jsonOut}`));
    }
    if (opts.mdOut) {
      await mkdir('reports', { recursive: true }).catch(() => {});
      await writeFile(opts.mdOut, toMarkdown(report), 'utf-8');
      console.log(chalk.gray(`Markdown written to ${opts.mdOut}`));
    }

    process.exit(worst === 'error' ? 1 : 0);
  });

await program.parseAsync();

function stripTrailingSlash(u: string): string {
  return u.endsWith('/') ? u.slice(0, -1) : u;
}

function pickCheckers(only?: string, skip?: string, withA11y?: boolean): readonly string[] {
  const onlySet = only ? new Set(only.split(',').map((s) => s.trim())) : null;
  const skipSet = skip ? new Set(skip.split(',').map((s) => s.trim())) : new Set<string>();
  if (!withA11y) skipSet.add('accessibility');
  return ALL_CHECKERS.filter((c) => (onlySet ? onlySet.has(c) : true) && !skipSet.has(c));
}

function aggregateWorst(severities: Severity[]): Severity {
  const order: Severity[] = ['pass', 'info', 'warning', 'error'];
  let worst: Severity = 'pass';
  for (const s of severities) {
    if (order.indexOf(s) > order.indexOf(worst)) worst = s;
  }
  return worst;
}

/** Drop the bulky `responses` field before serialising the status checker. */
function omitResponses<T extends CheckerResult & { responses?: unknown }>(r: T): CheckerResult {
  const { responses: _omit, ...rest } = r as any;
  void _omit;
  return rest;
}

/**
 * Treat www / new-web / staging / preview subdomains as the same site for
 * host-comparison purposes. Returns the apex (`plexicus.ai`) for any of those.
 */
function stripStagingPrefix(host: string): string {
  return host.replace(/^(www|new-web|staging|preview)\./, '');
}

/**
 * Rewrite a URL so its host/protocol matches the target. Returns null if the
 * URL belongs to a different application (e.g. `app.plexicus.ai`) or a host
 * that doesn't share the target's apex domain — those aren't part of the
 * marketing-site SEO surface this tool monitors.
 */
export function normalizeToTarget(rawUrl: string, target: URL): string | null {
  let u: URL;
  try { u = new URL(rawUrl); } catch { return null; }
  // Different apex (e.g. user has external links in their sitemap somehow) — drop.
  if (stripStagingPrefix(u.hostname) !== stripStagingPrefix(target.hostname)) return null;
  // app.plexicus.ai etc — separate apps, not the marketing site.
  if (u.hostname.startsWith('app.') || u.hostname.startsWith('docs.') || u.hostname.startsWith('api.')) return null;
  u.protocol = target.protocol;
  u.hostname = target.hostname;
  u.port = target.port;
  return u.toString();
}
