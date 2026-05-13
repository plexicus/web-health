// Human-readable terminal output. Optimised for the GH Actions log + local
// dev runs. Truncates long finding lists.

import chalk from 'chalk';
import type { HealthReport, CheckerResult } from '../types.ts';

const SEV_COLOR = {
  pass: chalk.green,
  info: chalk.cyan,
  warning: chalk.yellow,
  error: chalk.red,
};

const SEV_ICON = {
  pass: '✓',
  info: 'ℹ',
  warning: '⚠',
  error: '✗',
};

export function printReport(report: HealthReport): void {
  const line = '─'.repeat(64);
  console.log();
  console.log(chalk.bold(`Plexicus Web Health Report`));
  console.log(chalk.gray(`Target:    ${report.target}`));
  console.log(chalk.gray(`Reference: ${report.reference ?? '(none)'}`));
  console.log(chalk.gray(`Generated: ${report.generatedAt}`));
  console.log(chalk.gray(`Duration:  ${report.durationSec}s`));
  console.log(chalk.gray(`Sitemap:   ${report.totalUrls} URLs`));
  console.log(line);

  for (const c of report.checkers) {
    printChecker(c);
  }

  console.log(line);
  const tone = SEV_COLOR[report.worst];
  console.log(tone.bold(`Overall: ${SEV_ICON[report.worst]} ${report.worst.toUpperCase()}`));
  console.log();
}

function printChecker(c: CheckerResult): void {
  if (!c.ran) {
    console.log(`  ${chalk.gray('-')} ${chalk.bold(c.name.padEnd(20))} ${chalk.gray('skipped')}  ${chalk.gray(JSON.stringify(c.metrics))}`);
    return;
  }
  const tone = SEV_COLOR[c.worst];
  const icon = SEV_ICON[c.worst];
  const metrics = Object.entries(c.metrics)
    .map(([k, v]) => `${chalk.gray(k)}=${v}`)
    .join(' ');
  console.log(`  ${tone(icon)} ${chalk.bold(c.name.padEnd(20))} ${tone(c.worst.padEnd(8))} ${chalk.gray(`(${c.durationMs}ms)`)}  ${metrics}`);

  const errs = c.findings.filter((f) => f.severity === 'error').slice(0, 5);
  for (const f of errs) {
    console.log(`      ${chalk.red('✗')} ${f.url}`);
    console.log(`        ${chalk.gray(f.message)}`);
  }
  const warns = c.findings.filter((f) => f.severity === 'warning').slice(0, 3);
  for (const f of warns) {
    console.log(`      ${chalk.yellow('⚠')} ${f.url}`);
    console.log(`        ${chalk.gray(f.message)}`);
  }
  const moreErr = c.findings.filter((f) => f.severity === 'error').length - errs.length;
  const moreWarn = c.findings.filter((f) => f.severity === 'warning').length - warns.length;
  if (moreErr > 0 || moreWarn > 0) {
    console.log(chalk.gray(`      … +${moreErr} errors, +${moreWarn} warnings (see JSON report)`));
  }
}
