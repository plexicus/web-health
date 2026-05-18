// Parallel HTTP fetcher used by every checker that needs to hit a URL.
// Captures redirect chains explicitly so the redirects checker can reason
// about hop count and self-loops.

import pLimit from 'p-limit';
import type { FetchResult } from './types.ts';
import { CONCURRENCY, REQUEST_TIMEOUT_MS, REQUEST_RETRIES } from './config.ts';

const USER_AGENT = 'plexicus-web-health/0.1 (+https://github.com/plexicus/web-health)';

interface FetchOptions {
  method?: 'HEAD' | 'GET';
  /**
   * When `method === 'HEAD'` and the server returns 405 (Method Not Allowed)
   * or 403 (Forbidden — Twitter/X, Reddit, and other anti-scraper sites do
   * this), automatically retry the same URL with GET. Default: true. Pass
   * `false` to disable and get the raw HEAD status (rarely useful).
   *
   * Without this fallback, the external-links checker reports false-positive
   * "broken" warnings for every URL that legitimately rejects HEAD requests.
   */
  fallbackToGetOnHeadFailure?: boolean;
  timeoutMs?: number;
  retries?: number;
}

/** Status codes that frequently mean "HEAD isn't supported here, try GET." */
const HEAD_FALLBACK_STATUSES = new Set([403, 405, 501]);

/**
 * Manually follow redirects so we can log every hop (Fetch's `redirect: 'follow'`
 * collapses the chain and only exposes the final URL).
 */
export async function fetchUrl(url: string, opts: FetchOptions = {}): Promise<FetchResult> {
  const method = opts.method ?? 'GET';
  const timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const retries = opts.retries ?? REQUEST_RETRIES;

  const start = performance.now();
  const redirectChain: FetchResult['redirectChain'] = [];

  let attempt = 0;
  let lastErr: unknown;

  while (attempt <= retries) {
    try {
      let current = url;
      let res: Response | null = null;
      // Max 8 hops total — pathological redirect loops shouldn't crash us.
      for (let hop = 0; hop < 8; hop++) {
        const ctrl = new AbortController();
        const timeoutId = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          res = await fetch(current, {
            method,
            redirect: 'manual',
            headers: { 'user-agent': USER_AGENT, 'accept': 'text/html,*/*;q=0.8' },
            signal: ctrl.signal,
          });
        } finally {
          clearTimeout(timeoutId);
        }

        if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
          const next = new URL(res.headers.get('location')!, current).toString();
          redirectChain.push({ from: current, to: next, status: res.status });
          current = next;
          continue;
        }
        break;
      }

      if (!res) throw new Error('No response after 8 hops');

      // HEAD-not-supported fallback. Many production endpoints (form POST
      // routes, anti-scraper services, edge proxies) refuse HEAD with 405
      // or 403 but answer 200 to GET. Without this retry the external-links
      // checker drowns in false-positive warnings.
      if (
        method === 'HEAD' &&
        opts.fallbackToGetOnHeadFailure !== false &&
        HEAD_FALLBACK_STATUSES.has(res.status)
      ) {
        return fetchUrl(url, {
          ...opts,
          method: 'GET',
          fallbackToGetOnHeadFailure: false, // prevent loop
        });
      }

      const body = method === 'HEAD' ? '' : await res.text();
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => { headers[k] = v; });

      return {
        url,
        finalUrl: res.url || url,
        status: res.status,
        redirectChain,
        durationMs: Math.round(performance.now() - start),
        headers,
        body,
      };
    } catch (err) {
      lastErr = err;
      attempt++;
      if (attempt > retries) break;
    }
  }

  return {
    url,
    finalUrl: url,
    status: 0,
    redirectChain,
    durationMs: Math.round(performance.now() - start),
    headers: {},
    body: '',
    error: lastErr instanceof Error ? lastErr.message : String(lastErr),
  };
}

/**
 * Fetch many URLs in parallel with a concurrency cap. Returns results in
 * the same order as the input.
 */
export async function fetchMany(
  urls: string[],
  opts: FetchOptions = {},
  onProgress?: (done: number, total: number) => void,
): Promise<FetchResult[]> {
  const limit = pLimit(CONCURRENCY);
  let done = 0;
  return Promise.all(
    urls.map((u) =>
      limit(async () => {
        const r = await fetchUrl(u, opts);
        done++;
        onProgress?.(done, urls.length);
        return r;
      }),
    ),
  );
}
