// Shared type vocabulary for all checkers + the reporter.

export type Severity = 'pass' | 'info' | 'warning' | 'error';

export type CheckerName =
  | 'status'
  | 'sitemap-diff'
  | 'redirects'
  | 'seo-meta'
  | 'images'
  | 'internal-links'
  | 'external-links'
  | 'security-headers'
  | 'accessibility';

/** One row in a checker result table. */
export interface Finding {
  url: string;
  severity: Severity;
  message: string;
  /** Free-form extra detail — status code, redirect chain, missing tags, etc. */
  details?: Record<string, unknown>;
}

/** Aggregated output of a single checker. */
export interface CheckerResult {
  name: CheckerName;
  ran: boolean;
  /** Wall-clock duration in milliseconds. */
  durationMs: number;
  /** Highest severity in `findings`. */
  worst: Severity;
  /** Per-URL findings. Empty array = all pages passed. */
  findings: Finding[];
  /** Free-form summary numbers shown in console + markdown report. */
  metrics: Record<string, number | string>;
}

/** The full report written to disk + posted to a GitHub issue. */
export interface HealthReport {
  generatedAt: string;
  target: string;
  reference?: string;
  /** Total wall-clock seconds. */
  durationSec: number;
  /** Overall pass/fail based on `worst` across all checkers. */
  worst: Severity;
  /** Total URL inventory size from the target sitemap. */
  totalUrls: number;
  checkers: CheckerResult[];
}

export interface FetchResult {
  url: string;
  /** Final URL after following redirects. */
  finalUrl: string;
  status: number;
  /** Redirect chain: each entry is the URL that issued the redirect (not the final). */
  redirectChain: { from: string; to: string; status: number }[];
  /** Response time in ms (TTFB-ish — full body included). */
  durationMs: number;
  headers: Record<string, string>;
  /** HTML body. Empty for HEAD requests. */
  body: string;
  error?: string;
}
