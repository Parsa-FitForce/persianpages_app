# PersianPages SEO Growth Plan

Status: active execution plan
Recorded: December 20, 2026

Related documents:

- [Historical recovery strategy](seo-recovery-strategy.md)
- [Recovery implementation plan](seo-recovery-implementation-plan.md)
- [Search Console rollout log](search-console-rollout-log.md)

## Outcome

Recover non-brand, long-tail search traffic by rebuilding the page type that historically worked: a current, useful, stable page for an individual diaspora business, supported by strong city/category hubs and exact legacy redirects.

The goal is not a larger sitemap. The goal is more verified pages earning impressions and clicks without recreating the thin, stale, or duplicate catalog that Google previously declined to index.

## Baseline

Live production baseline before this plan's first release:

- 31 canonical URLs in the root sitemap.
- 1 homepage, 27 substantial browse hubs, and 3 reviewed standalone listings.
- 50 recovered diaspora listings publicly readable: 3 reviewed/indexable and 47 unverified/noindex previews.
- All 31 sitemap URLs return 200, a self-canonical, indexable rendered HTML, unique content, and at least one internal link from another sitemap page.
- The last recorded Search Console state still showed visibility concentrated on the homepage. A fresh connected Search Console snapshot is required before judging this release.

## Current release state

Production after the December 20 Wave 1 expansion:

- 37 canonical URLs in the root sitemap: one homepage, 27 substantial browse hubs, and nine reviewed standalone listings.
- 51 recovered diaspora records: 48 active and three inactive.
- Nine records are reviewed/indexable, 40 remain unverified, and two are retired. Of the unverified records, 39 are readable noindex previews and one remains inactive.
- 59 historical routes resolve as 50 exact redirects, seven controlled pending 404s, and two gone responses.
- The six newly reviewed pages return 200 with identical browser/Googlebot HTML, self-canonicals, indexable robots policy, visible current content, and business structured data.
- The complete 37-URL sitemap crawl has no failed pages, no unexpected noindex directives, no canonical mismatches, no duplicate rendered bodies, and no internal orphans.

## Decisions carried forward

1. Do not rebuild the site or reset Search Console. Neither action restores lost URL history or authority.
2. Keep the exact old-to-new redirects. Never redirect an unrelated retired page to the homepage.
3. Keep search, filters, authentication, thin combinations, and unverified standalone pages out of the sitemap.
4. Keep the 25-record browse threshold until Search Console shows that the concentrated hubs are being indexed and served.
5. Index a recovered listing only after current identity evidence, useful unique copy, complete contact/location data, and duplicate review.
6. A noindex historical preview must not contribute content to an indexable browse hub until it has a current trust signal.
7. Every indexable listing must have a normal crawlable link from the homepage or an indexable hub; sitemap-only discovery is a release failure.
8. Structured data must describe visible, verified facts. Do not use a generic site image as a business image or emit business markup for unverified previews.
9. Treat an intermittent 503, wrong canonical, empty body, duplicate body, or orphaned sitemap URL as a failed release.
10. Expand in cohorts, measure, then continue. Do not publish dozens of new indexable URLs merely to create activity.

## Workstream 1: quality and crawl reliability

The first release under this plan implements:

- Exclusion of unverified recovered legacy records from the indexable browse corpus.
- Retirement of the synthetic `نمونه سرویس فراگیر` source record and 410 responses for both exact legacy routes that targeted it.
- LocalBusiness markup only on indexable listing pages.
- Real business images only in LocalBusiness markup; no generic fallback image.
- ISO country codes and valid category keywords in business structured data.
- A reviewed-information badge and visible reviewed-page section on the homepage.
- Direct homepage discovery for the complete 15-record Wave 1 ceiling.
- One retry for transient metadata reads at the edge before returning a controlled 503.
- A post-deploy crawl of every sitemap URL, including status, HTML, H1, canonical, robots, duplicate-body, and internal-orphan checks.

Release gate:

- All local builds and tests pass.
- A clean database can apply every migration.
- The production deployment succeeds.
- The expanded production canary passes.
- The synthetic canonical page returns 404 after retirement and its two legacy routes return 410.
- The root sitemap remains limited to the intended canonical set.

## Workstream 2: finish Wave 1

Target: up to 15 reviewed, complete standalone listings total, initially concentrated in Toronto and Los Angeles.

Prioritization order:

1. Live authoritative website that clearly matches the business identity.
2. Current phone, address or service area confirmed by the business or an authoritative public source.
3. For immigration, legal, medical, financial, or other high-trust categories, current regulator or professional-register evidence where applicable.
4. Unique factual description that helps a visitor understand services, language, location, and how to make contact.
5. A coherent city/category cohort that strengthens an existing useful hub.
6. No duplicate modern listing and no conflicting business identity.

Immediate hold or retirement signals:

- Demo/sample content or dummy contact data.
- Website/domain mismatch, takeover, malware warning, or unrelated redirect.
- Business cannot be shown to exist currently.
- Materially conflicting name, phone, address, category, or ownership.
- Copied promotional text without enough verifiable facts.

Each approved record receives an evidence date, verification method, corrected current fields, a final editorial review, and a canonical/redirect/sitemap check. Historical approval alone is never enough.

## Workstream 3: earn authority

Code alone will not recover the old site's authority. For every reviewed listing:

1. Ask the business owner to verify or claim the page.
2. Give the owner the exact canonical URL and ask them to link to it from their website's press, community, partners, or directory page when appropriate.
3. Pursue relevant Iranian community organizations, chambers, local publications, professional associations, and event/resource pages for editorial links to the strongest city hubs.
4. Link only to the most relevant listing or hub; do not run a generic bulk-link campaign.
5. Track the referring page, target URL, contact date, outcome, and whether the link is live.

Suggested owner message:

> PersianPages restored your historical business page and recently reviewed its public details. Please check the page and send any corrections. If it is useful to your customers, you may also link to the canonical page from your official website so people can find your Persian-language listing.

## Workstream 4: Search Console measurement

After the release:

1. Record 7-day, 28-day, and 3-month clicks, impressions, CTR, and average position.
2. Export the top pages and queries, including zero-click impressions.
3. Record indexed/not-indexed totals and the leading exclusion reasons.
4. Submit the existing root sitemap once after the release; do not delete and recreate the property.
5. Inspect the homepage, representative listings across the nine-page reviewed cohort, one strong country hub, one city hub, one exact legacy redirect, and one retired 410.
6. Request indexing only for the small reviewed representative set. Let the sitemap handle the remaining eligible URLs.
7. Repeat the same snapshot weekly so changes are comparable.

The Search Console property must be connected before these measurements can be refreshed. Until then, production crawl results establish technical health but do not prove indexing or ranking progress.

## Expansion gates

Move from 3 to 15 reviewed listings when the pages pass review and production checks. Do not start Wave 2 until:

- Google has crawled the Wave 1 targets.
- There is no shared technical exclusion pattern.
- At least some non-home pages begin earning impressions, or URL Inspection confirms indexing while demand/authority work continues.
- The new pages remain internally linked and the sitemap contains no unverified records.

If reviewed pages remain predominantly `Crawled - currently not indexed`, stop adding URLs. Improve evidence, content usefulness, internal prominence, and external authority on that cohort first.

## Weekly scorecard

Record these numbers every week:

- Sitemap URLs: total, listing, and browse.
- Reviewed/indexable listings and unverified previews.
- Sitemap URLs returning 200/self-canonical/indexable HTML.
- Sitemap orphans and duplicate rendered bodies.
- Search Console indexed URLs and exclusion reasons.
- Organic clicks, impressions, CTR, and average position.
- Non-home pages and queries with impressions.
- New referring domains and links to reviewed listings/hubs.
- Owner claims, corrections, and completed verification reviews.

## 30-day execution sequence

### Days 1-3

- Deploy and verify the quality/reliability release.
- Connect Search Console and record the baseline.
- Submit the unchanged root sitemap once.
- Start evidence review for the strongest Toronto records.

### Days 4-10

- Complete the next reviewed Toronto cohort.
- Correct or retire mismatched records rather than forcing them through.
- Contact the reviewed businesses for owner confirmation and links.

### Days 11-20

- Complete the strongest Los Angeles cohort.
- Strengthen only the hubs supported by genuinely current records.
- Review Search Console query/page impressions and adjust titles or copy only where real demand appears.

### Days 21-30

- Compare the weekly snapshots.
- Continue Wave 1 only if the crawl/indexing gates remain healthy.
- Prioritize authority outreach and page improvements if Google crawls but does not index the reviewed cohort.

## What not to do

- Do not index all 47 previews.
- Do not lower quality thresholds to inflate sitemap counts.
- Do not generate hundreds of city/category pages.
- Do not mass-produce generic AI introductions.
- Do not remove and recreate Search Console.
- Do not change framework or rendering architecture without evidence of a rendering defect.
- Do not treat a successful sitemap submission as traffic progress.

