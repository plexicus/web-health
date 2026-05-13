# Reference snapshot

`urls-snapshot.txt` is the **contract** this monitor enforces: every URL in this list must continue to return 200 on the live site, with no redirect-to-404, no canonical drift, and no sitemap omission.

`sitemap-snapshot.xml` is the raw sitemap-index that was fetched when the snapshot was taken — kept for forensic comparison.

## When to refresh

Refresh **only** when there's an intentional URL change:
- A page was migrated to a new path AND a 301 redirect was added for the old path.
- A page was retired with explicit SEO sign-off (de-indexed via robots, removed from sitemap, redirected to closest equivalent).
- A whole new section of the site goes live and its URLs should now be considered canonical.

To refresh:

```bash
bun run snapshot --target=https://www.plexicus.ai
git add reference/
git commit -m "snapshot: refresh URL reference after <reason>"
```

Every reference commit message should explain **why** the contract changed. Reviewers must check the diff (added / removed URLs) before merging.

## Initial bootstrap

The first run of `bun run snapshot` writes both files from the live production sitemap-index at `https://www.plexicus.ai/sitemap-index.xml`. That captures ~5,400 URLs across blog, glossary, CWE, and main pages buckets. From that point on, the monitor will detect anything that disappears from the live sitemap.
