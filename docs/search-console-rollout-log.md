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
