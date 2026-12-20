# PersianPages Historical SEO Recovery Strategy

Status: approved direction, implementation in progress
Recorded: December 15, 2026

Detailed execution plan: [seo-recovery-implementation-plan.md](seo-recovery-implementation-plan.md)

Active growth plan: [seo-growth-plan.md](seo-growth-plan.md)

## Executive finding

PersianPages did not originally lose its search visibility because of the 2026 rebuild or a Google penalty. The decisive failure began on February 11, 2022, when every database-backed PHP page started returning the same database authentication error with HTTP 200.

The old application used PHP's obsolete `mysql_connect()` client. The database server requested an authentication method the client did not understand, and the application terminated with this message:

> I cannot connect to the database because: The server requested authentication method unknown to the client

Because the response status remained 200, status-only uptime checks could report the site as healthy. In reality, the homepage, country pages, search results, and every business listing had become identical error pages.

Normal dynamic rendering stopped on February 11, 2022 and did not resume until February 23, 2023. By then, Google had lost the site's listing-level search footprint. The 2026 rebuild compounded the damage by replacing the old URL space and content corpus without exact redirects or a complete migration.

## Evidence and timeline

The conclusion is based on the August 31, 2023 cPanel backup, the shared IranList/PersianPages SQL dump, archived AWStats data, source code, the old sitemap, and Wayback captures.

| Date | Observed state |
| --- | --- |
| December 2021-January 2022 | Dynamic pages rendered normally. Homepage responses averaged 26-29 KB and listing responses averaged 15-17 KB. |
| February 1-10, 2022 | Normal dynamic HTML continued. |
| February 11, 2022 | Dynamic-page bandwidth collapsed to roughly 102 bytes per request. |
| March 2022-January 2023 | Homepage, `index.php`, and `listings.php` returned the same database error with HTTP 200. Static resources such as `sitemap.xml` continued to work. |
| February 23, 2023 | Dynamic HTML began rendering normally again. |
| April 2023 | Wayback captured a functioning homepage again, but historical Google visibility had not recovered. |
| February 2026 | The modern site launched without preserving the complete legacy content and URL mapping. |

Wayback evidence:

- [Working homepage, December 19, 2021](https://web.archive.org/web/20211219180843id_/http://persianpages.com/)
- [Broken homepage, March 15, 2022](https://web.archive.org/web/20220315145042id_/http://persianpages.com/)
- [Broken listing, April 17, 2022](https://web.archive.org/web/20220417070240id_/http://persianpages.com/listings.php?listing_id=1022601)
- [Working homepage again, April 7, 2023](https://web.archive.org/web/20230407115937id_/http://persianpages.com/)

Historical Google referrals recorded by AWStats were already declining, but the database failure caused the terminal collapse:

| Period | Google referrals |
| --- | ---: |
| 2019 | 7,292 |
| 2020 | 4,879 |
| 2021 | 2,610 |
| January 2022 | 148 |
| March 2022 | 17 |
| June 2022 | 2 |

These are server-log referrals, not Search Console clicks. They are still useful for the direction and timing of the change.

## What the old site was doing right

The old site's advantage was its content and URL model, not its obsolete PHP implementation.

1. It rendered complete business information in the first HTML response.
2. Every approved business had a stable, crawlable detail URL.
3. Listing titles and descriptions contained the business name, city, country, phone, and actual business description.
4. The homepage, category results, and nearby-business sections linked directly to listing pages.
5. The sitemap contained the exact approved listing corpus rather than generated empty combinations.
6. URLs and content had accumulated history since 2009.
7. The taxonomy was specific: approved listings used 81 primary categories, which captured long-tail Farsi searches more precisely than the modern ten broad categories.
8. The shared corpus is Iran-heavy: 373 of 424 approved records are in Iran. Because the database served both PersianPages and IranList and record-level site ownership is not explicit enough, those domestic records must not be assumed to belong in PersianPages.
9. Search demand was primarily listing-level and long-tail. Logged queries included specific local services, business names, and city/service combinations in Farsi.

This does not mean every old page was high quality. The old records were added between 2009 and 2017, traffic was declining before the outage, and many records are now stale. The winning pattern should be restored without blindly republishing every historical record as current.

## Recovered PersianPages inventory

The shared SQL database contains two products:

- `AD_*` tables: IranList classifieds; out of scope for PersianPages recovery.
- Unprefixed `LISTINGS`, `BUSINESS_CATEGORIES`, `IMAGES`, and related directory tables whose record-level ownership is not sufficiently explicit for the Iran inventory.

Recovered PersianPages facts:

- 672 total historical listing rows.
- 424 approved rows.
- All 424 approved IDs match the old sitemap exactly; no sitemap listing is missing.
- 373 approved listings are in Iran.
- 378 have descriptions.
- 318 have addresses.
- 208 have websites.
- 170 approved listings have 357 recoverable images.
- Across the full 424-row source, the earlier structural analysis found 94 strong records, 220 medium-or-better records, and 204 incomplete or thin records before present-day verification; those totals are forensic context, not the import scope.
- There is effectively no confident duplicate overlap with the current 1,493-record production corpus.

The approved recovery scope is therefore the 51 businesses outside Iran only: Canada (26), the United States (20), the United Kingdom (2), and Germany, France, and Sweden (1 each). These records cover 10 cities and 32 specific primary categories; 44 have descriptions, 40 addresses, 51 phones, 29 websites, and 20 have 47 recoverable images. The 373 Iran records remain forensic evidence only and are excluded from manifests, images, routes, imports, and publication.

The raw SQL also contains user records, contact data, password material, and visitor IP history. It must never be committed, copied into application fixtures, or uploaded to an unsecured service.

## Recovery strategy

### Phase 1: Preserve identity and provenance

Add explicit migration fields rather than encoding historical information in free text:

- A source-scoped legacy ID with a composite unique index.
- `legacySource`, identifying the originating site and recovery corpus.
- `legacyCategoryId` and legacy category label.
- Original creation/update dates where useful.
- A current verification state and `lastVerifiedAt` timestamp.

Do not import IranList `AD_*` records, legacy users, passwords, bills, raw visits, or unrelated account data.
Do not import the 373 approved records located in Iran; their site ownership is ambiguous and they are outside the diaspora directory scope.

### Phase 2: Build a dry-run, idempotent importer

The importer must:

- Audit all 424 approved source rows against the old sitemap, then select only the 51 records outside Iran.
- Map the 32 selected historical categories into the modern taxonomy while retaining the specific legacy category label.
- Generate deterministic, collision-safe modern slugs.
- Preserve Farsi and English business names where available.
- Import descriptions, locations, public business contact information, and images selectively.
- Produce a dry-run report before writing anything.
- Be safe to rerun without duplicating listings or images.

Import every selected record into a staging or non-indexable state first. Historical approval is not equivalent to current business verification.

### Phase 3: Restore exact legacy URL handling

Maintain a permanent mapping from every selected historical listing ID to its modern canonical URL:

```text
/listings.php?listing_id=1022601 -> /listing/<canonical-slug>
```

Also preserve the known historical aliases and country entry points, including `/faragir`, `/paradise`, `/hlf`, and `index.php?country_code=...`.

Rules:

- Redirect only to the exact equivalent listing or relevant country page.
- Never redirect unrelated legacy URLs to the homepage.
- Use 410 for records deliberately retired without an equivalent.
- Keep the mapping durable even if a modern slug later changes.

### Phase 4: Verify and enrich before indexing

Review all 51 selected records, prioritizing the most complete Toronto and Los Angeles cohorts, but verify each business before treating it as current. Verification can use owner confirmation, successful phone verification, an authoritative current website, or a strong external business identity match.

Each public legacy listing should visibly disclose when its details were last verified. Stale records can remain useful for historical lookup or owner-claim flows, but they should remain `noindex` until verified.

### Phase 5: Restore the historically successful page type

Individual business pages generated the old site's long-tail visibility. The current policy should continue to exclude thin or untrusted pages, but it must allow verified, complete standalone listings to be indexed.

An indexable listing should have:

- A current trust or verification signal.
- A unique canonical URL.
- A meaningful Farsi or English business name.
- A useful description.
- A valid location and specific category.
- At least one public contact or identity signal.
- No near-duplicate canonical competitor.
- Server-rendered HTML with visible business content and internal links.

The sitemap must contain only canonical pages that meet this policy.

### Phase 6: Recover diaspora topical depth carefully

Use the selected records to restore specific category semantics for diaspora businesses. Do not add Iran coverage from this shared dump and do not create hundreds of empty category/city combinations. Build hubs only where verified listings support a genuinely useful page.

Retain the modern broad category for navigation while using the historical specific category in listing copy, structured data, filters, and relevant hub content.

### Phase 7: Rebuild authority and monitor recovery

After verified listings and redirects are live:

1. Submit the concentrated sitemap in Search Console.
2. Inspect representative legacy redirects and canonical targets.
3. Track indexed standalone listings, impressions, queries, and referring sitemaps.
4. Pursue relevant community, chamber, media, and business-owner links to the recovered listings and hubs.
5. Expand indexing only after Google consistently indexes and serves the first verified cohort.

## Engineering safeguards

The 2022 incident must be impossible to repeat silently.

### Correct failure semantics

- A database or rendering failure must return 5xx, normally 503, never a generic HTTP 200 page.
- Error responses must be `noindex` and must not emit a canonical for a successful page.
- Do not include raw database errors or credentials in public responses.

### Content-aware monitoring

Status-only monitoring is insufficient. A production canary must validate at least:

- Homepage, one listing, and one browse page.
- Expected title, canonical, and visible main-content markers.
- A plausible non-empty response body.
- Different content hashes for unrelated URLs.
- Database-backed data in the rendered response.
- Googlebot HTML and ordinary browser HTML.

Alert if several unrelated public URLs suddenly return the same body, even when their status is 200.

### Release verification

After changes to CloudFront, Lambda@Edge, metadata, routing, database access, or sitemap policy:

- Test every sitemap URL from a cold cache when practical.
- Test representative legacy query-string redirects.
- Confirm missing routes return a real 404 or controlled `noindex` response.
- Confirm indexable pages return unique content, a self-canonical, and crawlable internal links.
- Verify the production database-backed page, not only `/api/health` or a static asset.

## Lessons learned

1. Search equity belongs to durable URLs and useful content, not to a framework or visual design.
2. A successful redesign must begin with an inventory of existing URLs, content, traffic, and redirects.
3. HTTP 200 does not mean a page is healthy. Content and semantics must be monitored.
4. A backend failure that produces identical indexable pages can erase years of search history.
5. Sitemaps do not compensate for broken, thin, stale, or untrusted pages.
6. Reducing low-quality URLs is correct, but removing every standalone listing also removes the page type that historically attracted long-tail traffic.
7. Historical data should be recovered selectively, verified, and enriched—not discarded and not blindly republished.
8. A full rebuild is not a substitute for migration discipline.
9. Keep forensic backups, but store sensitive database and account exports outside Git.

## Decision

Do not rebuild PersianPages again solely to address SEO. Keep the modern application and renderer, then restore the valuable parts of the historical content model for the 51 selected diaspora businesses: exact legacy identity, verified standalone listing pages, detailed category semantics, internal discoverability, and permanent redirects.
