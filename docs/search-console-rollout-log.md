# PersianPages Search Console Rollout Log

This log records comparable Search Console snapshots and the exact external actions taken after reviewed SEO releases. It does not replace the live production crawl or the weekly growth scorecard.

## December 20, 2026 — Wave 1 expansion

Property: `sc-domain:persianpages.com`

### Production release state

- Deployed commit: `abab12a49fd14df964ec848189b1c0699e138d81`
- Root sitemap: 37 canonical URLs: one homepage, 27 browse pages, and nine verified listings.
- Recovered batch: 51 records: 48 active, nine `VERIFIED`, 40 `UNVERIFIED`, and two `RETIRED`.
- Legacy routes: 50 redirects, seven pending, and two gone.
- Pre-apply snapshot: `persianpages-before-wave1-20261220-230424` (`available`, encrypted).
- Production promotion: six listings promoted, one duplicate retired, and one historical route retargeted.
- Independent resume: zero listing, retirement, or route writes.
- Post-release canary: [GitHub Actions run 50696553027](https://github.com/Parsa-FitForce/persianpages_app/actions/runs/50696553027) passed the complete browser, Googlebot, database, and sitemap audit.

### Sitemap submissions

No sitemap or Search Console property was deleted or recreated.

| Sitemap | Action | Submitted | Last read | Status | Discovered pages | Videos |
| --- | --- | --- | --- | --- | ---: | ---: |
| `https://persianpages.com/sitemap.xml` | Resubmitted once | Dec 20, 2026 | Dec 20, 2026 | Success | 37 | 0 |
| `https://persianpages.com/sitemap-listings.xml` | Resubmitted once; prior error cleared | Dec 20, 2026 | Dec 20, 2026 | Success | 9 | 0 |
| `https://persianpages.com/sitemap-browse.xml` | Resubmitted once | Dec 20, 2026 | Dec 20, 2026 | Success | 27 | 0 |
| `https://persianpages.com/sitemap-static.xml` | Resubmitted once | Dec 20, 2026 | Jun 28, 2026 | Success | 2 | 0 |

The live static sitemap contains one canonical URL. Search Console still shows its historical two-page count because Google did not reread it immediately after submission. The root sitemap already reports the correct 37-page union.

### Search performance baseline

| Range | Clicks | Impressions | CTR | Average position |
| --- | ---: | ---: | ---: | ---: |
| Last 7 days | 0 | 4 | 0% | 1.3 |
| Last 28 days | 0 | 11 | 0% | 1.5 |
| Last 3 months | 0 | 24 | 0% | 1.2 |

The 28-day query table had no rows. The only page row was the homepage with zero clicks and 11 impressions.

### Page indexing baseline

- Indexed: 1
- Not indexed: 38
- Crawled — currently not indexed: 12
- Discovered — currently not indexed: 24
- Excluded by `noindex`: 1
- Page with redirect: 1

### Wave 1 URL inspection

Google reported all six newly verified canonical URLs as `URL is not on Google` and `URL is unknown to Google`. No last crawl, crawler type, fetch, indexing-allowed, or canonical values were available because Google had not fetched the pages. Search Console did not yet report a referring sitemap during inspection, although the refreshed listing sitemap subsequently completed successfully with all nine listing URLs.

The inspected URLs were:

- `https://persianpages.com/listing/farmers-insurance-los-angeles`
- `https://persianpages.com/listing/sunflower-florist-vancouver`
- `https://persianpages.com/listing/homelife-victory-toronto`
- `https://persianpages.com/listing/city-wide-plumbing-los-angeles`
- `https://persianpages.com/listing/florence-home-health-care-los-angeles`
- `https://persianpages.com/listing/sayan-photo-toronto`

Indexing requests for the Farmers Insurance and Sunflower Florist pages reached the live-URL test but failed with Search Console's generic server-side message: `We had a problem submitting your indexing request. Please try again later.` The failure was neither a quota nor permission error. No request was recorded. Further requests were stopped to avoid repeated submissions during the same failure window; successful manual requests are therefore zero of six.

### Expansion decision

- Do not start Wave 2 yet.
- Let the successfully read nine-page listing sitemap drive discovery.
- Retry the small indexing-request set after the Search Console submission service has had time to recover.
- Recheck sitemap read state, the six URL inspections, indexing totals, and performance on the next weekly snapshot.
- If the reviewed pages become predominantly `Crawled — currently not indexed`, improve usefulness, internal prominence, and external authority before adding more indexable URLs.

## December 26, 2026 — Wave 1 follow-up

- All four submitted sitemaps show Success. Last reads: root (37 URLs), listings (9), and browse (27) on Dec 20; static (1, down from the stale report of 2) on Dec 23. All four were submitted Dec 20. The live root exactly matches the union of the split sitemaps.
- Page indexing was last updated Dec 20 and still shows 1 indexed and 38 not indexed: 12 crawled but not indexed, 24 discovered but not indexed, one `noindex`, and one redirect. Manual Actions and Security Issues say `No issues detected`. Crawl Stats through Dec 24 reports no host problems and 214 requests on the apex over 90 days, all classified as refresh in the report.
- Both the 7-day (Dec 18–24) and 28-day (Nov 27–Dec 24) Web reports show 1 click, 7 impressions, 14.3% CTR, average position 23, only the homepage in Pages, and no reported query rows. The previous 7-day/28-day snapshots showed 0 clicks and 4/11 impressions. Search Console reports seven external links, all to the homepage; these are reported links, not a complete backlink inventory.
- All six Wave 1 URL Inspection index reports still show `URL is unknown to Google`, no referring sitemap, no crawl information, and no pending request indicated at inspection. Google's smartphone live test fetched and visibly rendered Sayan Photo, confirmed indexing was allowed and saw the exact self-canonical. This is not an indexing crawl.
- Follow-up submissions: Search Console accepted one request each for [Sayan Photo](https://search.google.com/search-console/inspect?resource_id=sc-domain%3Apersianpages.com&id=A9LlQR5cY8QE3Oty9IETnQ) and [Farmers Insurance](https://search.google.com/search-console/inspect?resource_id=sc-domain%3Apersianpages.com&id=Nj7bcymBp_28p-hgBcIj3w). Both dialogs said `Indexing requested` and confirmed the URL was added to a priority crawl queue. The two-request follow-up is complete. No manual requests were sent for the other four; do not resend or equate this with indexing.
- The homepage and indexable country guides link to all six. Toronto and Vancouver already link to the reviewed listings located inside those cities. The Los Angeles and Toronto guides did not consistently link to reviewed listings in neighboring cities. The targeted guide update adds a separately labeled list of current, canonical listings nearby without changing the local result count, city filters, indexing thresholds, or sitemap membership.
- All six historical listing URLs and the duplicate City Wide historical URL returned exact one-hop 301s to the right targets, which served 200, for both browser and Googlebot user agents. The production sitemap canary passed with all 37 URLs. No legacy routes or sitemap submissions were changed.

### December 30 and January 6 checkpoints

- Recheck the same six URL Inspection index reports, the two key sitemap reads, and the 7-day and 28-day query/page results. Record exact crawl dates and first non-homepage impressions. Do not treat Analytics direct traffic or Google's live fetch as proof of indexing progress.
- The two manual request slots for this follow-up have been used. Observe the crawl and indexing results without requesting again or resubmitting sitemaps.
- Keep Wave 2 on hold. If there is still no indexing crawl on January 6, investigate discovery and referring links. If crawled but mostly not indexed, improve the pages and seek relevant editorial links before adding new indexable URLs. Consider Wave 2 only when all six show a crawl, no shared technical exclusion appears, and we see indexing or impressions beyond the homepage.
