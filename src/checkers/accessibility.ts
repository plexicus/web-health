// Playwright + axe-core scan on priority pages. SLOW (~3–5s per page) —
// runs only when the CLI flag `--with-a11y` is passed, or on the weekly
// cron schedule. Output: serious & critical axe violations as warnings.

import type { CheckerResult, Finding, Severity } from '../types.ts';

interface AxeViolation {
  id: string;
  impact: 'minor' | 'moderate' | 'serious' | 'critical' | null;
  description: string;
  helpUrl: string;
  nodes: { target: string[] }[];
}

export async function runAccessibilityCheck(urls: string[]): Promise<CheckerResult> {
  const start = performance.now();
  const findings: Finding[] = [];
  let totalViolations = 0;
  let totalCritical = 0;
  let totalSerious = 0;
  let pagesChecked = 0;

  // Lazy-import: Playwright is heavy (~200MB browsers) and we don't want it
  // to be a hard requirement of running the lighter checkers.
  const [{ chromium }, { default: AxeBuilder }] = await Promise.all([
    import('playwright'),
    import('@axe-core/playwright'),
  ]);

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    for (const url of urls) {
      try {
        await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
        const { violations } = await new AxeBuilder({ page }).analyze();
        pagesChecked++;

        for (const v of violations as AxeViolation[]) {
          if (v.impact !== 'serious' && v.impact !== 'critical') continue;
          totalViolations++;
          if (v.impact === 'critical') totalCritical++;
          else totalSerious++;
          findings.push({
            url,
            severity: v.impact === 'critical' ? 'error' : 'warning',
            message: `axe: ${v.id} (${v.impact}) — ${v.description}`,
            details: { helpUrl: v.helpUrl, nodes: v.nodes.length, sample: v.nodes[0]?.target },
          });
        }
      } catch (err) {
        findings.push({
          url,
          severity: 'info',
          message: `axe scan failed: ${(err as Error).message}`,
        });
      }
    }
  } finally {
    await browser.close();
  }

  const worst: Severity =
    totalCritical > 0 ? 'error' : totalSerious > 0 ? 'warning' : 'pass';

  return {
    name: 'accessibility',
    ran: true,
    durationMs: Math.round(performance.now() - start),
    worst,
    findings,
    metrics: {
      pagesChecked,
      totalViolations,
      critical: totalCritical,
      serious: totalSerious,
    },
  };
}
