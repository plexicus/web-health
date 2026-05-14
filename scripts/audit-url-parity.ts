#!/usr/bin/env bun
// One-off audit: take every URL from the reference snapshot (www.plexicus.ai),
// rewrite its host to a target site, HEAD-check each in parallel, and produce
// a sorted markdown fix-list grouped by section + status code.
//
// Usage:
//   bun run scripts/audit-url-parity.ts --target=https://new-web.plexicus.ai
//
// Output: prints summary to stdout + writes reports/parity-{date}.md and
// reports/parity-{date}.json.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fetchMany } from '../src/crawler.ts';
import type { FetchResult } from '../src/types.ts';

const args = new Map(process.argv.slice(2).map((a) => {
  const eq = a.indexOf('=');
  return [a.slice(0, eq), a.slice(eq + 1)];
}));
const target = stripSlash(args.get('--target') ?? 'https://new-web.plexicus.ai');
const oldOrigin = stripSlash(args.get('--reference') ?? 'https://www.plexicus.ai');

function stripSlash(u: string) { return u.endsWith('/') ? u.slice(0, -1) : u; }

console.log(`Reference origin: ${oldOrigin}`);
console.log(`Target origin:    ${target}`);

// Load the reference URLs.
const referenceText = await readFile('reference/urls-snapshot.txt', 'utf-8');
const referenceUrls = referenceText
  .split('\n')
  .map((s) => s.trim())
  .filter((s) => s && !s.startsWith('#'));

console.log(`Reference URLs:   ${referenceUrls.length}`);

// Keep only URLs from the reference origin (e.g. drop app.plexicus.ai entries).
const sameOrigin = referenceUrls.filter((u) => u.startsWith(oldOrigin + '/') || u === oldOrigin || u === oldOrigin + '/');
const skipped = referenceUrls.length - sameOrigin.length;
console.log(`Skipped (off-origin, e.g. app.plexicus.ai): ${skipped}`);

// Rewrite to the target origin.
const targetUrls = sameOrigin.map((u) => u.replace(oldOrigin, target));
console.log(`URLs to probe:    ${targetUrls.length}\n`);

// HEAD-probe everything in parallel. GET is more reliable than HEAD against
// GitHub Pages (which sometimes returns wrong status for HEAD).
const start = performance.now();
let done = 0;
const results = await fetchMany(targetUrls, { method: 'GET' }, (d, t) => {
  done = d;
  if (d % 250 === 0 || d === t) {
    process.stdout.write(`\r  progress: ${d}/${t}  (${Math.round((d / t) * 100)}%)`);
  }
});
const durationMs = Math.round(performance.now() - start);
console.log(`\n  done in ${(durationMs / 1000).toFixed(1)}s\n`);

// Group results.
interface Bucket {
  ok: FetchResult[];
  redirect: FetchResult[]; // status 3xx — still counts as a miss under strict rules
  notFound: FetchResult[];
  serverError: FetchResult[];
  unreachable: FetchResult[];
  clientError: FetchResult[]; // other 4xx
}

const sections = new Map<string, Bucket>();

function sectionOf(url: string): string {
  // Drop hostname + leading slash, group by first non-locale segment.
  const path = new URL(url).pathname.replace(/^\/+/, '').replace(/\/+$/, '/');
  if (!path || path === '/') return '(root)';
  // Locale-prefix? e.g. /ar/... /es/... — strip it.
  const parts = path.split('/');
  const LOCALES = new Set(['ar','cs','da','de','es','fi','fr','he','id','it','ja','nl','no','pl','pt','sv','tr','vi','zh']);
  const first = parts[0] && LOCALES.has(parts[0]) ? (parts[1] ?? '(root)') : parts[0];
  return first || '(root)';
}

function classify(r: FetchResult, b: Bucket) {
  if (r.error || r.status === 0) b.unreachable.push(r);
  else if (r.status === 404 || r.status === 410) b.notFound.push(r);
  else if (r.status >= 500) b.serverError.push(r);
  else if (r.status >= 400) b.clientError.push(r);
  else if (r.status >= 300) b.redirect.push(r);
  else b.ok.push(r);
}

for (const r of results) {
  const sec = sectionOf(r.url);
  let b = sections.get(sec);
  if (!b) { b = { ok: [], redirect: [], notFound: [], serverError: [], unreachable: [], clientError: [] }; sections.set(sec, b); }
  classify(r, b);
}

// Build markdown report.
const totalOk = results.filter((r) => r.status >= 200 && r.status < 300).length;
const totalFail = results.length - totalOk;

let md = `# URL parity audit — ${new Date().toISOString().split('T')[0]}\n\n`;
md += `**Reference:** \`${oldOrigin}\` (5,444 URLs in committed snapshot)\n`;
md += `**Target:**    \`${target}\`\n`;
md += `**Duration:**  ${(durationMs / 1000).toFixed(1)}s\n`;
md += `**Skipped (off-origin):** ${skipped} URLs (e.g. \`app.plexicus.ai/login\` — out of scope)\n\n`;

md += `## Summary\n\n`;
md += `| Outcome | Count | % |\n|---|---:|---:|\n`;
md += `| ✅ 200 OK | ${totalOk} | ${pct(totalOk, results.length)} |\n`;
md += `| ❌ Missing or broken | ${totalFail} | ${pct(totalFail, results.length)} |\n\n`;

md += `### Failure breakdown\n\n`;
md += `| Status | Count |\n|---|---:|\n`;
const flatFail = {
  '404 Not Found': 0,
  '4xx Client error (other)': 0,
  '5xx Server error': 0,
  '3xx Redirect (still a miss under strict rules)': 0,
  'Network unreachable': 0,
};
for (const b of sections.values()) {
  flatFail['404 Not Found'] += b.notFound.length;
  flatFail['4xx Client error (other)'] += b.clientError.length;
  flatFail['5xx Server error'] += b.serverError.length;
  flatFail['3xx Redirect (still a miss under strict rules)'] += b.redirect.length;
  flatFail['Network unreachable'] += b.unreachable.length;
}
for (const [k, v] of Object.entries(flatFail)) md += `| ${k} | ${v} |\n`;
md += `\n`;

md += `## By section\n\n`;
md += `Section = the first path segment after locale stripping. Sorted by miss count descending.\n\n`;
md += `| Section | OK | 404 | Other 4xx | 5xx | 3xx | Unreach | Total | Pass % |\n`;
md += `|---|---:|---:|---:|---:|---:|---:|---:|---:|\n`;

const sortedSections = [...sections.entries()].sort(
  (a, b) =>
    (b[1].notFound.length + b[1].clientError.length + b[1].serverError.length + b[1].redirect.length + b[1].unreachable.length) -
    (a[1].notFound.length + a[1].clientError.length + a[1].serverError.length + a[1].redirect.length + a[1].unreachable.length),
);

for (const [sec, b] of sortedSections) {
  const total = b.ok.length + b.notFound.length + b.clientError.length + b.serverError.length + b.redirect.length + b.unreachable.length;
  md += `| \`${sec}\` | ${b.ok.length} | ${b.notFound.length} | ${b.clientError.length} | ${b.serverError.length} | ${b.redirect.length} | ${b.unreachable.length} | ${total} | ${pct(b.ok.length, total)} |\n`;
}
md += `\n`;

md += `## Fix list (every failing URL)\n\n`;
for (const [sec, b] of sortedSections) {
  const fails = [...b.notFound, ...b.clientError, ...b.serverError, ...b.redirect, ...b.unreachable];
  if (fails.length === 0) continue;
  md += `### \`${sec}\` — ${fails.length} miss${fails.length === 1 ? '' : 'es'}\n\n`;
  // Show at most 60 per section to keep the doc readable.
  const shown = fails.slice(0, 60);
  for (const r of shown) {
    const reason = r.error
      ? `unreachable: ${r.error}`
      : r.status === 0
      ? 'no response'
      : r.status >= 300 && r.status < 400
      ? `${r.status} redirect → ${r.finalUrl}`
      : `${r.status}`;
    md += `- \`${r.url}\` — ${reason}\n`;
  }
  if (fails.length > shown.length) md += `- _…and ${fails.length - shown.length} more (see JSON report)_\n`;
  md += `\n`;
}

const today = new Date().toISOString().split('T')[0];
await mkdir('reports', { recursive: true });
await writeFile(`reports/parity-${today}.md`, md);
await writeFile(
  `reports/parity-${today}.json`,
  JSON.stringify({
    generatedAt: new Date().toISOString(),
    referenceOrigin: oldOrigin,
    targetOrigin: target,
    durationMs,
    totals: { ok: totalOk, fail: totalFail, probed: results.length, skipped },
    sections: Object.fromEntries(
      [...sections.entries()].map(([k, v]) => [
        k,
        {
          ok: v.ok.length,
          notFound: v.notFound.map((r) => r.url),
          clientError: v.clientError.map((r) => ({ url: r.url, status: r.status })),
          serverError: v.serverError.map((r) => ({ url: r.url, status: r.status })),
          redirect: v.redirect.map((r) => ({ url: r.url, finalUrl: r.finalUrl, status: r.status })),
          unreachable: v.unreachable.map((r) => ({ url: r.url, error: r.error })),
        },
      ]),
    ),
  }, null, 2),
);

console.log(`────────────────────────────────────────────────────────────`);
console.log(`Total probed:  ${results.length}`);
console.log(`✅ 200 OK:     ${totalOk} (${pct(totalOk, results.length)})`);
console.log(`❌ Failing:    ${totalFail} (${pct(totalFail, results.length)})`);
console.log(``);
console.log(`Reports written:`);
console.log(`  reports/parity-${today}.md`);
console.log(`  reports/parity-${today}.json`);

function pct(n: number, d: number): string {
  if (d === 0) return '—';
  return `${((n / d) * 100).toFixed(1)}%`;
}
