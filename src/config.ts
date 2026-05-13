// Single source of truth for what we monitor.

/**
 * Default monitoring target. Override with --target on the CLI.
 * The old / current production site is what users + Google see.
 */
export const DEFAULT_TARGET = 'https://www.plexicus.ai';

/**
 * Path to the sitemap index relative to the target host. The old Astro
 * sitemap integration produces a sitemap-index plus per-bucket sub-sitemaps
 * (blog, glossary, cwe, pages).
 */
export const SITEMAP_INDEX_PATH = '/sitemap-index.xml';

/**
 * Priority pages where we run the deeper (slower) per-URL checks:
 *   • SEO metadata fetch + parse
 *   • Image alt-text coverage
 *   • Internal-link crawl
 *   • Accessibility (Playwright + axe)
 *
 * Keep this list tight — accessibility checks at ~5 seconds each add up.
 */
export const PRIORITY_PATHS = [
  '/',
  '/pricing/',
  '/contact/',
  '/support/',
  '/legal/',
  '/blog/',
  '/aspm-application-security-posture-management/',
  '/vibe-coding-security/',
  '/cloud-container-security/',
  '/cspm-cloud-security-posture-management/',
  '/free-sast-tool/',
  '/comparison/',
  '/glossary/',
  '/cwe/',
];

/**
 * Concurrent HTTP requests during the full-sitemap status scan. Anything
 * higher than ~25 starts looking like a DoS to the origin; 12 keeps a clean
 * ~5,500-URL scan inside 2 minutes on a warm cache.
 */
export const CONCURRENCY = 12;

/** Per-request timeout (ms). */
export const REQUEST_TIMEOUT_MS = 15_000;

/** Number of retries per URL before giving up. */
export const REQUEST_RETRIES = 1;

/** Slow-response warning threshold (ms). */
export const SLOW_THRESHOLD_MS = 3_000;

/** Redirect-chain depth above which we flag the URL. */
export const MAX_REDIRECT_HOPS = 3;

/** Expected security headers (presence-only check; we don't validate values). */
export const REQUIRED_SECURITY_HEADERS = [
  'strict-transport-security',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'content-security-policy',
];

/** Reference snapshot location. */
export const REFERENCE_SITEMAP_PATH = 'reference/sitemap-snapshot.xml';
export const REFERENCE_URLS_PATH = 'reference/urls-snapshot.txt';
