// Sitemap fetching + parsing. The target uses an Astro-style sitemap-index
// pointing at per-bucket sub-sitemaps. We flatten everything into a single
// URL list (deduped, sorted).

import { XMLParser } from 'fast-xml-parser';
import { fetchUrl } from './crawler.ts';

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
});

/** Pull the sitemap-index XML as a string. */
export async function fetchSitemapXml(sitemapUrl: string): Promise<string> {
  const res = await fetchUrl(sitemapUrl, { method: 'GET' });
  if (res.status !== 200) {
    throw new Error(`Sitemap fetch failed: ${sitemapUrl} → ${res.status} ${res.error ?? ''}`);
  }
  return res.body;
}

/**
 * Parse a sitemap-index XML string + recursively fetch every <sitemap><loc>
 * sub-sitemap and merge their URLs.
 */
export async function expandSitemapIndex(sitemapXml: string): Promise<string[]> {
  const parsed = parser.parse(sitemapXml);

  const subSitemaps = extractLocs(parsed?.sitemapindex?.sitemap);
  if (subSitemaps.length > 0) {
    // It IS an index — fetch each sub-sitemap and flatten.
    const allUrls: string[] = [];
    for (const sub of subSitemaps) {
      try {
        const subXml = await fetchSitemapXml(sub);
        const subParsed = parser.parse(subXml);
        allUrls.push(...extractLocs(subParsed?.urlset?.url));
      } catch (err) {
        console.warn(`  ! could not load sub-sitemap ${sub}: ${(err as Error).message}`);
      }
    }
    return dedupSort(allUrls);
  }

  // Plain urlset (not an index).
  return dedupSort(extractLocs(parsed?.urlset?.url));
}

function extractLocs(items: unknown): string[] {
  if (!items) return [];
  const arr = Array.isArray(items) ? items : [items];
  return arr
    .map((x: any) => (typeof x === 'string' ? x : x?.loc))
    .filter((s: unknown): s is string => typeof s === 'string' && s.length > 0);
}

function dedupSort(arr: string[]): string[] {
  return Array.from(new Set(arr)).sort();
}
