# PersianPages SEO Recovery Implementation Plan

Status: implementation in progress; Milestones 0 through 9 operationally deployed; alarm delivery destination pending; Milestone 10 Search Console rollout in progress. The 51-record diaspora batch now has 48 live pages: nine reviewed/indexable listings and 39 unverified/noindex previews. Two records are retired and one additional unverified record remains inactive.
Recorded: December 15, 2026
Related strategy: [seo-recovery-strategy.md](seo-recovery-strategy.md)

Active growth execution: [seo-growth-plan.md](seo-growth-plan.md)

## 1. Objective

Recover the valuable parts of the pre-2022 PersianPages search footprint without reintroducing the legacy PHP application or publishing stale data as current.

The completed program will:

- Preserve the identity of the 51 approved historical PersianPages listings outside Iran selected for recovery.
- Restore exact handling for every historical listing URL and known alias.
- Import only allowlisted public business fields and recoverable images.
- Keep imported records hidden or `noindex` until reviewed.
- Publish and index verified, complete standalone business pages in controlled waves.
- Restore the original specific category semantics for the selected diaspora businesses.
- Detect database, renderer, cache, and identical-body failures before they can damage search visibility.
- Replace unsafe production schema synchronization with reviewed migrations.

## 2. Non-goals

- Do not restore or execute the old PHP application.
- Do not import IranList `AD_*` tables.
- Do not import the 373 approved `LISTINGS` rows located in Iran, their images, or their legacy routes.
- Do not import legacy users, passwords, bills, visitor logs, IP addresses, contact-person fields, or private email records.
- Do not make all 51 selected records indexable immediately.
- Do not recreate the 32 selected legacy categories as thin indexable hubs.
- Do not redirect unresolved or retired URLs to the homepage.
- Do not reset or recreate the Search Console property.
- Do not perform another full-site rewrite.

## 3. Working decisions

These defaults let implementation proceed without hiding the remaining business choices:

1. The modern React, Express, PostgreSQL, CloudFront, and Lambda@Edge architecture remains.
2. Recovery is diaspora-only. The 373 approved records in Iran are forensic source inventory, not import candidates.
3. Every recovered record enters a non-public or non-indexable state first.
4. Historical approval is provenance, not current verification.
5. Business email and contact-person fields are excluded from the initial migration.
6. Public phone, address, and website data are exposed only after review confirms that the business identity is still current.
7. The current broad category remains the navigation category. The specific legacy category is retained as an additional label and search/content signal.
8. Search indexing expands in waves. A failed wave pauses expansion; it does not trigger a redesign.

## 4. Current architecture constraints

The implementation must account for these existing behaviors:

- Production startup currently runs `prisma db push --accept-data-loss` and the seed script. This is too risky for a historical import and must be replaced first.
- The seed script runs on every production startup and deletes records matching its demo-data condition. Production seeding must be removed from the application entrypoint.
- There is no checked-in Prisma migration history.
- CloudFront's default behavior has `query_string = false`. A legacy URL such as `/listings.php?listing_id=1022601` loses its query parameters before reaching the S3 origin.
- The viewer-request CloudFront Function can see the query string before cache lookup. It is the correct place to rewrite legacy query URLs into unique internal paths.
- Lambda@Edge renders public HTML during origin-response and can replace an S3 403/404 with HTML or a redirect.
- The canonical legacy-ID mapping is too large and too mutable to hard-code in a CloudFront Function. It belongs in PostgreSQL.
- Listing indexability is calculated independently in server and client code. That duplication can drift and should be removed.
- The current location configuration originally lacked Vaughan, which is required by two selected Canadian records.
- The current taxonomy has ten broad categories; the selected diaspora corpus uses 32 specific primary categories.
- `/api/health` does not query the database, and production checks only status, not rendered content.
- Several metadata error paths currently return fallback JSON with HTTP 200. Backend/rendering failures must instead become retryable 503 responses.

## 5. Target data model

### 5.1 Listing additions

Add the following nullable or defaulted fields to `Listing`:

| Field | Purpose |
| --- | --- |
| `titleEn String?` | Preserve an English business name without replacing the Farsi display name. |
| `legacySource String?` | Originating site, such as `persianpages.com`; the separate `importBatchId` identifies a recovery run. |
| `legacyRecordId Int?` | Original listing ID for lookup and auditing. It is unique together with `legacySource`, because the recovered database served both PersianPages and IranList and their numeric ID spaces can overlap. |
| `legacyCategoryId Int?` | Original category ID. |
| `legacyCategoryLabel String?` | Specific original Farsi category label. |
| `legacyAddedAt DateTime?` | Historical creation date. |
| `legacyUpdatedAt DateTime?` | Historical update date. |
| `verificationStatus VerificationStatus` | `UNVERIFIED`, `PENDING`, `VERIFIED`, `STALE`, or `RETIRED`. |
| `verificationMethod String?` | Owner claim, phone, authoritative website, external source, or manual review. |
| `lastVerifiedAt DateTime?` | Current verification timestamp. |
| `contentUpdatedAt DateTime?` | Honest content date used for sitemap `lastmod`; import time is not content freshness. |
| `importBatchId String?` | Makes the import auditable and reversible by batch. |

Keep existing `isClaimed` and `phoneVerified` fields. They remain first-party trust signals.

### 5.2 LegacyRoute model

Create a durable routing table rather than tying redirects to current slugs:

```prisma
enum LegacyRouteDisposition {
  PENDING
  REDIRECT
  GONE
}

model LegacyRoute {
  id                String                 @id @default(cuid())
  key               String                 @unique
  source            String
  kind              String
  legacyListingId   Int?
  targetListingId   String?
  targetPath        String?
  disposition       LegacyRouteDisposition @default(PENDING)
  importBatchId     String?
  createdAt         DateTime               @default(now())
  updatedAt         DateTime               @updatedAt

  targetListing Listing? @relation(fields: [targetListingId], references: [id], onDelete: SetNull)

  @@unique([source, legacyListingId])
  @@index([targetListingId])
  @@index([disposition])
  @@index([importBatchId])
  @@index([source, kind])
}
```

Example keys:

```text
persianpages.com:listing:1022601
persianpages.com:alias:faragir
persianpages.com:country:US
persianpages.com:country:WORLD
```

This supports multiple historical IDs or aliases pointing to one canonical listing, explicit 410 decisions, slug changes, and future merges.

### 5.3 Trust rule

Move the trust decision into one server-owned helper. A listing can be indexable only when it passes the existing completeness and deduplication rules plus one of these current trust conditions:

- `isClaimed` is true.
- `phoneVerified` is true.
- `verificationStatus` is `VERIFIED` and `lastVerifiedAt` is within the accepted review window.

The initial external/manual verification window should be 12 months. Owner claims and phone verification follow their existing lifecycle.

Expose `seoIndexable` and `canonicalPath` in the listing API so the React page does not duplicate server eligibility logic.

## 6. Delivery milestones

### Milestone 0: Protect the source material

Implementation note (December 17, 2026): private source hashes were recorded locally under the ignored `.private/` directory, the recovery batch ID was assigned, and repository ignore rules now exclude raw dumps, archives, manifests, and extracted data. Git-history and CI-artifact checks remain part of the pre-import gate.

Tasks:

- Record SHA-256 hashes for the cPanel ZIP and SQL dump in a private operator runbook.
- Store the raw artifacts outside Git on encrypted local storage.
- Add ignore rules for `.private/`, `legacy-data/`, SQL dumps, extracted images, and generated manifests.
- Assign the recovery batch ID `persianpages-diaspora-v1-2023-08-31`.
- Preserve the aggregate forensic report, not raw personal data, in repository documentation.
- Confirm that no raw artifact or generated manifest is present in Git history or CI artifacts.

Acceptance criteria:

- `git ls-files` finds no ZIP, SQL, raw image, private manifest, email, user, or visit export.
- The documented source hashes reproduce locally.

### Milestone 1: Make production database changes safe

This milestone ships before any legacy schema or data work.

Implementation note (December 17, 2026): the baseline migration, migration-only production entrypoint, production Prisma dependency, Docker context exclusions, CI validation job, bounded dependency security updates, and first-deployment runbook are implemented. The baseline applied cleanly to a disposable PostgreSQL 15 database, was a no-op on its second application, matched the Prisma schema exactly, and passed a production-container startup test. The production dependency audit reports zero vulnerabilities; CI now blocks high/critical production advisories. In production, the encrypted pre-change snapshot reached `available`, the live schema diff was empty, the baseline was marked applied, migration status was current, and aggregate counts remained unchanged at 336 users, 10 categories, 1,511 listings, and 3 phone-verification rows.

Tasks:

- Take and verify an RDS snapshot.
- Create a Prisma baseline migration matching the current production schema.
- Mark the baseline as applied in production without recreating tables.
- Change production startup from `prisma db push --accept-data-loss` to `prisma migrate deploy`.
- Remove production seeding from `docker-entrypoint.prod.sh`.
- Move required category bootstrap data into a reviewed migration or an explicit one-time administrative command.
- Keep local development seeding available, but never run it implicitly in production.
- Add CI commands for `prisma validate`, server build, migration validation, SEO policy checks, client build, Lambda tests, and Terraform validation.

Acceptance criteria:

- A production-compatible container starts without `db push` or seeding.
- A fresh local database can be built from migrations.
- Applying migrations twice is a no-op.
- No migration contains destructive SQL unless separately reviewed and approved.
- Production row counts remain unchanged after the safety deployment.

Rollback:

- Roll back the application image; do not restore the RDS snapshot unless an actual data mutation occurred.

### Milestone 2: Add provenance, verification, and route schema

Implementation note (December 18, 2026): the additive schema, migration, server-owned trust policy, detail-API canonical fields, source-scoped legacy uniqueness, and aggregate-only operator report are implemented and deployed. The migration built a fresh PostgreSQL 15 database, was a no-op on a second application, and had no schema drift. A production-shaped test retained the same row count and non-sensitive row fingerprint, assigned `UNVERIFIED` safely, and accepted the same numeric legacy ID for `persianpages.com` and `iranlist.com`. API, crawler metadata, and sitemap integration checks agreed for canonical, duplicate, externally verified, and retired synthetic listings. Production migration status is current with no schema drift; counts remain 336 users, 10 categories, 1,511 listings, and 3 phone-verification rows, with all existing listings safely defaulted to `UNVERIFIED` and zero legacy routes. A post-deployment negative-path crawl exposed that Lambda@Edge converted a valid metadata 404 into a 503; the renderer now preserves structured 404/410 responses while still failing closed on 5xx or malformed metadata, with regression tests in CI.

Tasks:

- Add `VerificationStatus`, the new `Listing` fields, and `LegacyRoute` through an additive Prisma migration.
- Add indexes for legacy lookup, verification queues, import batches, and route disposition.
- Update API serialization and TypeScript types.
- Update SEO eligibility tests for claimed, phone-verified, externally verified, stale, retired, and unverified listings.
- Add an operator-only report command that summarizes counts by verification state and import batch without printing contact data.

Acceptance criteria:

- Existing 1,511 stored production listings (1,493 currently active/public) retain their current behavior.
- Existing indexability inventory is unchanged.
- New fields have safe defaults and do not require backfilling private data.

### Milestone 3: Build the offline extractor and validator

Implementation note (updated December 18, 2026): the allowlisted streaming reader, deterministic extractor, strict validator, explicit category/location resolvers, sitemap reader, image sanitizer, safe aggregate reporter, and write-disabled import preview are implemented. Manifest schema v2 validates all 424 approved source IDs against the historical sitemap, explicitly excludes country code `IR`, and emits only the 51 selected diaspora records and their 47 images. Synthetic fixtures prove that an Iran row and image cannot enter the selected manifest. Two independent extractions produced the same manifest SHA-256 (`1b38e2276f7100382d57bf16feec2203d2872086a79bfd45a8685c539a091a45`), the same safe-report SHA-256 (`bedc3f85be390283ec41d1e7d482020a31fb38a79f27baa0f55d3e52985bd3e2`), and byte-identical sets of 47 sanitized WebP assets. The prior 424-row schema-v1 manifest now fails validation. Private artifacts remain under ignored `.private/` paths; only the public-safe aggregate result is documented in [legacy-extraction-report.md](legacy-extraction-report.md).

Create a dedicated `server/scripts/legacy/` module with:

```text
types.ts
mysql-dump-reader.ts
extract.ts
validate.ts
category-map.ts
city-map.ts
image-extractor.ts
import.ts
report.ts
fixtures/
```

Extractor rules:

- Stream the 1.8 GB dump; never load it as one string.
- Parse only allowlisted tables: `LISTINGS`, `BUSINESS_CATEGORIES`, `CITIES`, `COUNTIRIES`, and `IMAGES`.
- Ignore every `AD_*`, `USERS`, `BILLS`, and `VISITS` statement.
- Select only records with `status = approved` and country code other than `IR`.
- Allowlist destination fields. Do not carry usernames, passwords, contact-person names, emails, fax fields, visitor data, or billing data.
- Normalize Arabic/Persian character variants and whitespace without rewriting names semantically.
- Normalize country and city values through explicit maps.
- Normalize the ten selected diaspora cities to the modern application labels, including Vaughan.
- Generate deterministic slugs using the business name, city, and legacy ID as the collision fallback.
- Produce a private JSON manifest and a public-safe aggregate report.
- Refuse to proceed on an unmapped category, unmapped city, duplicate legacy ID, invalid required field, or unexpected row count.

Expected validation totals:

- 672 historical PersianPages listing rows parsed.
- 424 approved source listings audited.
- 424/424 source sitemap IDs matched before filtering.
- 373 Iran listings explicitly excluded.
- 51 diaspora listings and 51 unique legacy IDs selected.
- 51/51 selected sitemap IDs matched.
- 10 selected cities across six countries.
- 32 selected primary legacy categories.
- 585 historical image rows overall.
- 47 image rows associated with 20 selected listings.

Image rules:

- Validate file signatures rather than trusting legacy MIME labels.
- Reject corrupt or non-image payloads.
- Strip EXIF and other metadata.
- Transcode to a safe JPEG/WebP format with bounded dimensions and file size.
- Deduplicate by SHA-256.
- Use deterministic keys such as `uploads/legacy/<legacy-id>/<sha256>.webp`.
- Preserve the distinction between logo and photo in the private manifest, even though the current `photos` field is a flat list.

Tests:

- Use small synthetic SQL fixtures only; never commit extracts from the real dump.
- Cover escaped quotes, Farsi text, `NULL`, multiline escaped descriptions, duplicate IDs, malformed rows, and binary image fields.

Acceptance criteria:

- Two extractions from the same source produce identical manifest hashes.
- The safe report contains no email addresses, phone numbers, street addresses, usernames, password material, or IP addresses.
- Every selected record has a deterministic category, country, city, and slug candidate.

### Milestone 4: Map taxonomy and locations

Implementation note (December 18, 2026): complete for the diaspora-only scope. Vaughan was added to client, metadata, and sitemap maps. A CI parity check now compares all 20 countries and 125 cities across client and server, including country-aware disambiguation of Vaughan and Van. All 32 selected primary legacy category IDs map explicitly to one of the ten modern categories and unknown IDs fail closed. The original category label is retained for import, full-text search, rendered listing copy, structured-data keywords/additional type, and dashboard review.

Tasks:

- Keep Iran absent from the recovery location additions.
- Add the missing selected diaspora city, Vaughan, with a stable country-aware slug.
- Add a parity test so server and client country/city maps cannot drift.
- Create an explicit map for all 32 selected legacy category IDs to one of the modern broad categories.
- Store the original category label on each listing.
- Use the legacy label in listing body content, filters, structured data keywords/additional type, and verification tooling.
- Do not create an indexable hub for a legacy subcategory until verified inventory meets the normal hub threshold.

Acceptance criteria:

- No imported record falls back to the country selector because its country/city is unknown.
- Category mapping coverage is 32/32 and fails closed on unknown IDs.
- Country, city, and category URLs remain `noindex` unless they meet the existing verified-listing threshold.

### Milestone 5: Build the idempotent importer

Implementation note (December 18, 2026): implemented and validated against a disposable PostgreSQL database. The importer validates the canonical manifest hash and exact diaspora counts, upserts by legacy provenance, uses deterministic collision-safe slugs and image keys, refuses protected/reviewed state, uploads images before attaching photo URLs, emits aggregate before/after reconciliation plus ID-only outcomes, and supports report/resume/batch-disable. Production input is read only from a private, encrypted, lifecycle-limited S3 bucket; production writes require two explicit environment confirmations. CI exercises first apply, exact no-op rerun, Iran exclusion, image recovery, protected-state refusal, and batch disable using synthetic data.

Production completion note (December 19, 2026): the diaspora-only batch was reconciled in production at exactly 51 inactive, unclaimed, `UNVERIFIED` listings, 47 uploaded images, and 59 `PENDING` routes (51 listing IDs, 2 aliases, and 6 country routes). A deliberate second resume was an exact no-op: 51 unchanged listings, 59 unchanged routes, and 47 existing checksum-validated images. An independent report reproduced those totals, the public API returned 404 for staged slugs, none entered the sitemap, and the temporary private S3 transfer package was deleted and verified empty.

Importer modes:

```text
--dry-run
--apply --batch persianpages-diaspora-v1-2023-08-31
--resume --batch persianpages-diaspora-v1-2023-08-31
--report --batch persianpages-diaspora-v1-2023-08-31
--disable-batch --batch persianpages-diaspora-v1-2023-08-31
```

Behavior:

- Upsert by legacy provenance, not by title.
- Create every listing with `isActive = false`, `source = legacy`, and `verificationStatus = UNVERIFIED`.
- Create one `LegacyRoute` for each of the 51 selected listing IDs with `PENDING` disposition.
- Create route records for the known aliases and country entry points.
- Set `contentUpdatedAt` from honest historical data; do not use import time as freshness.
- Upload transformed images to the existing uploads bucket only after their listing upsert succeeds.
- Save image progress so a retry does not duplicate uploads.
- Never set `phoneVerified` or `isClaimed` during import.
- Never infer current verification from historical approval.
- Produce before/after counts and a per-record outcome code without printing private field values.

Production transfer:

- Place the private manifest and transformed images in a temporary encrypted, block-public-access S3 migration bucket or prefix readable only by the one-off ECS task role.
- Add a short lifecycle expiration and delete the source object after successful reconciliation.
- Do not use the public uploads bucket for the private manifest.
- Run the importer as a one-off ECS task using the same image and secret configuration as production.

Acceptance criteria:

- First dry run reports 51 creates and no writes.
- First apply creates exactly 51 staged listings, 51 listing-ID routes, 2 alias routes, and 6 country routes (59 routes total).
- Second apply reports only unchanged/up-to-date rows.
- Existing production records are not modified or deleted.
- Disabling the batch makes every imported listing non-public without deleting evidence.

### Milestone 6: Add legacy routing without cache collisions

Implementation note (December 19, 2026): deployed and production-validated. The viewer-request function rewrites validated listing, country, and known-alias requests into cache-unique internal paths before lookup; metadata resolves current database state; and Lambda@Edge emits controlled 301, 404, or 410 responses without exposing internal canonicals. Tests cover reordered and unrelated query parameters, malformed and oversized IDs, distinct-ID cache isolation, unsafe redirects, and metadata failures. Production smoke checks confirmed staged listing IDs and pending aliases/countries remain noindex 404s, `www` canonicalization preserves the legacy request, normal listing/home rendering is unchanged, the ECS service is healthy, and the final Terraform plan has no drift.

Use a three-part flow:

```text
viewer request
  /listings.php?listing_id=1022601
       ↓ rewrite before cache lookup
  /_legacy/listing/1022601
       ↓ Lambda@Edge metadata lookup
  301 /listing/<current-canonical-slug>
```

CloudFront Function tasks:

- Keep the existing `www` to apex redirect.
- Parse `listing_id` only when the URI is exactly `/listings.php` and the value is numeric.
- Rewrite it to `/_legacy/listing/<id>` and clear the query string.
- Rewrite old `index.php?country_code=...` requests to `/_legacy/country/<code>`.
- Rewrite known aliases (`/faragir`, `/paradise`, `/hlf`, country aliases, and `/World`) into corresponding internal legacy paths.
- Ignore unknown query parameters rather than creating cache variants.
- Reject malformed or oversized IDs.

API/meta tasks:

- Add `GET /api/meta/legacy/listing/:legacyId`.
- Add `GET /api/meta/legacy/country/:countryCode`.
- Return redirect metadata only when `LegacyRoute.disposition = REDIRECT` and the target is public.
- Return 410 metadata for `GONE`.
- Return a controlled 404 for `PENDING` or unknown records.

Lambda@Edge tasks:

- Add route patterns for the internal `/_legacy/...` paths.
- Support 301 and 410 responses directly without fetching or injecting the React shell.
- Set `Location`, canonical cache headers, and no response body for 301.
- Keep redirects to one hop.
- Never expose the internal `/_legacy` path as a canonical URL.

Why rewrite instead of forward the query string:

- CloudFront currently excludes query strings from the cache key.
- Rewriting the validated ID into the URI makes each historical listing cache-safe.
- The database remains the source of truth for the current target.
- Edge code stays small and does not need redeployment for every slug change or merge.

Acceptance criteria:

- All reviewed legacy routes produce exactly one of 301, 410, or controlled pending 404.
- No legacy URL redirects to the homepage unless the historical URL was genuinely the homepage.
- A `www` legacy URL takes at most two hops initially; the final implementation should combine host canonicalization and legacy routing into one apex target where possible.
- Query order and unrelated parameters cannot change the target.
- Repeated requests for different legacy IDs never share a cached target.

### Milestone 7: Add public legacy-listing behavior

Implementation note (December 19, 2026): deployed and production-validated without activating any recovered record. `scraped` and `legacy` records share a fail-closed claim policy; retired records cannot enter the claim flow. Browser and crawler presentation now share the server-owned current-trust decision, authoritative `seoIndexable`/`canonicalPath`, historical-data disclosure, honest content and verification dates, correction path, specific legacy label, and English `alternateName`. The sampled browser and Googlebot listing responses were byte-identical with matching title, canonical, robots, and H1. A post-deployment aggregate report on the deployed image reconfirmed 51 inactive `UNVERIFIED` listings, 47 photos, and all 59 routes still `PENDING`.

Tasks:

- Treat both `scraped` and `legacy` records as claimable unclaimed listings.
- Show a prominent historical/unverified notice for active unverified legacy records.
- Display `lastVerifiedAt` rather than import time as the verification date.
- Add a report-correction path and preserve the existing owner-claim flow.
- Display the specific legacy category label without creating a thin category link.
- Include `titleEn` as `alternateName` in structured data when present.
- Ensure the Farsi/English title, description, phone, website, and location shown to users match rendered bot HTML materially.
- Keep inactive records inaccessible and active-unverified records explicitly `noindex, follow`.
- Return 404 for inactive listings rather than serving a soft 200 page.
- Have the API return `seoIndexable` and `canonicalPath`; remove the duplicated React eligibility calculation.

Acceptance criteria:

- Owner, anonymous user, Googlebot, and social-preview HTML agree on the listing identity.
- Unverified pages cannot accidentally enter the sitemap.
- Verified pages have one self-canonical and one consistent robots decision.

### Milestone 8: Fix failure semantics and monitoring

Implementation note (December 19, 2026): operationally deployed and production-validated. The server has independent liveness and bounded database readiness semantics; dynamic metadata and sitemap failures fail closed with generic, non-cacheable 503 responses; and synthetic failure tests cover timeout, rejected database probes, private-detail suppression, and partial-sitemap prevention. Deployment verification and a scheduled six-hour canary compare browser and Googlebot identity, validate database-backed content and sitemap semantics, reject identical successful bodies, and wait for CloudFront invalidation. The deploy canary, an independent local canary, and a manually dispatched scheduled-canary run all passed after the ALB switched to `/api/ready`; ECS stabilized on the expected commit image; all six alarms reported `OK`; and a final Terraform plan reported no changes. Alarm delivery remains intentionally unbound until an operator-owned SNS destination is confirmed; the unrelated marketing topic is not reused.

API tasks:

- Split health endpoints into liveness and readiness.
- Readiness must perform a bounded `SELECT 1` database query.
- Metadata route failures return 503 JSON with noindex semantics, not fallback 200 metadata.
- Sitemap generation failure returns 503 rather than a misleading homepage-only sitemap.
- Public errors never include raw database messages or credentials.

Edge tasks:

- Preserve the existing 503 standalone-HTML fallback when metadata is unavailable.
- Add tests that a failed metadata read cannot produce an indexable 200.
- Add tests that two unrelated routes cannot receive the same successful fallback body.

External monitoring:

- Add a scheduled production canary for homepage, one verified listing, one browse hub, one missing URL, and one legacy redirect.
- Run requests as both a normal browser and Googlebot.
- Assert status, title, canonical, robots directive, H1/body marker, and expected database-backed text.
- Hash normalized bodies and alert if unrelated successful routes suddenly become identical.
- Alert on 5xx, missing canonical, empty main content, raw S3 errors, database-error phrases, or unexpected noindex.
- Add CloudWatch alarms and an explicit notification destination.

CI/CD tasks:

- Run Lambda tests in GitHub Actions.
- Run Terraform validation when Terraform files change.
- Add a post-deployment smoke job after ECS stability and CloudFront invalidation.
- Fail deployment verification when a database-backed production listing cannot be rendered.

Acceptance criteria:

- Simulated database failure makes readiness fail and public dynamic pages return 503/noindex.
- The canary detects a synthetic identical-body HTTP 200 failure.
- A successful deploy is not reported until production content checks pass.

### Milestone 9: Review and activate records in waves

Implementation note (December 20, 2026): the 10-record pilot review is complete and its three `READY_FOR_QA` corrections were staged in production on deployed commit `689b69a`; six `HOLD` records and one duplicate were not modified. The immutable production image first reported exactly three updates, zero protected candidates, 51 safe inactive listings, and 59 safe pending routes in write-disabled mode. The atomic apply then changed exactly three records, and an immediate resume reported all three unchanged with `updatesApplied: 0`. Independent review-stage and base-import reports agreed on 51 total listings, zero active/claimed/phone-verified/owned, 48 `UNVERIFIED`, three review-stage `PENDING`, zero `VERIFIED`/`RETIRED`, 43 inherited photo references, and all 59 routes `PENDING`. The corrected records use unique 525–566-character Farsi descriptions; four unapproved inherited image references were removed. Browser and Googlebot checks confirmed that all three canonical paths and corresponding legacy paths still return controlled 404/noindex responses with no redirects, and no staged path appears in the sitemap. The full production smoke suite passed, the temporary private S3 prefix was deleted, and the normal ECS API service remained healthy. No listing or legacy route was activated.

Production activation update (December 20, 2026): deployed commit `fb96624` activated the three reviewed records and four exact legacy routes after a write-disabled production dry run, encrypted restore snapshot, atomic apply, and zero-change resume. Deployed commit `cc5266b` then published the remaining safe records as unverified previews: 47 additional listings became readable and 48 additional listing/alias routes became redirects, while the known duplicate remained inactive. Final reconciliation is 51 total records, 50 active, one inactive duplicate, three `VERIFIED`, 48 `UNVERIFIED` (47 active previews plus the inactive duplicate), zero claimed/phone-verified/owned, 52 redirects, and seven pending routes (the duplicate plus six country routes). All 50 active canonical pages returned 200 for browsers and Googlebot with matching canonicals and robots policy; all 52 redirects were one-hop 301s; all seven pending routes returned 404. Only the three reviewed records are sitemap-eligible, so the accelerated publication added zero indexable URLs. The site-wide production smoke suite passed after its legacy-route canary was moved from a newly activated historical ID to a guaranteed missing ID.

Wave 1 expansion update (December 20, 2026): deployed commits `964c847`, `4e3d65c`, and `abab12a` added a fail-closed review-promotion workflow and preserved the exact managed retirement and `GONE` states already present in production. The final immutable-image dry run checked all 51 imported listings and all 59 routes and reported six promotions, one duplicate retirement, one route retarget, zero protected records, zero duplicate conflicts, and zero unexpected SEO-eligible pages. After encrypted snapshot `persianpages-before-wave1-20261220-230424` became available, the atomic apply promoted six records, retired the duplicate, and retargeted its historical route. A separate resume pass made zero writes. Final batch reconciliation is 51 records: 48 active, nine `VERIFIED`, 40 `UNVERIFIED`, and two `RETIRED`; the 59 legacy routes are 50 redirects, seven pending, and two gone. The root sitemap contains 37 canonical URLs: one homepage, 27 browse pages, and nine verified listings. Browser and Googlebot checks proved identical rendered bodies, self-canonicals, indexable robots policy, visible reviewed content, and business structured data for all six new listings. The duplicate canonical returns 404/noindex, its historical ID redirects once to the surviving City Wide listing, and the complete 37-URL production crawl passed status, canonical, robots, unique-body, and internal-link checks.

Record dispositions:

| State | Public | Indexable | Legacy route |
| --- | --- | --- | --- |
| Imported/unreviewed | No | No | Pending 404 |
| Valid but incomplete | Optional | No | 301 only if the page is useful to users |
| Verified and complete | Yes | Yes | Exact 301 |
| Duplicate/merged | Canonical target only | Canonical target only | Exact 301 to merged target |
| Closed, unsafe, or unrecoverable | No | No | 410 |

Wave plan:

1. **Pilot:** Review 10 records end to end to validate the workflow, copy, images, redirects, and claim behavior. Keep them noindex during QA.
2. **Wave 1:** Publish up to 15 currently verified, complete records. Prefer coherent Toronto and Los Angeles cohorts so useful diaspora hubs can form naturally.
3. **Wave 2:** Review the next strongest records across Canada and the United States, then the smaller United Kingdom and European cohorts.
4. **Wave 3:** Enrich and review the rest of the 51-record batch. Publish only records that become useful and current.
5. **Retirement review:** Mark truly obsolete or unsafe records `GONE`; keep unresolved records pending rather than guessing.

Verification checklist per listing:

- Business identity still exists.
- Name and category still describe the business.
- Phone belongs to the business or is omitted.
- Website is live, safe, and belongs to the business or is omitted.
- Address/city are current or explicitly marked as unavailable.
- Description is factual, unique, and not copied promotional spam.
- Images belong to the record and contain no unsafe/private material.
- No duplicate canonical listing exists.
- Verification method and date are recorded.
- Page passes the server SEO policy before route disposition becomes `REDIRECT` and sitemap inclusion is allowed.

### Milestone 10: Search Console rollout

Before submission:

- Crawl every live sitemap URL from a cold CloudFront cache.
- Test every Wave 1 legacy redirect and a sample of pending/gone routes.
- Confirm sitemap counts equal the server's indexability report.
- Confirm no staging, internal legacy, search, auth, or unverified URLs are in the sitemap.

Search Console steps:

- Submit the existing root sitemap after Wave 1 is live.
- Inspect the homepage, one eligible diaspora hub, two Wave 1 listings, one legacy URL target, and one representative 410.
- Request indexing only for a small representative set; allow sitemap discovery for the rest.
- Record the submission date, sitemap read date, inspection status, canonical, and crawl result in the project audit notes.

Expansion gates:

- Do not start Wave 2 until Google has crawled the Wave 1 targets and there is no technical exclusion pattern.
- If verified pages are predominantly `Crawled - currently not indexed`, pause expansion and improve those pages rather than adding URLs.
- If redirects, canonicals, or rendering fail, roll back the route disposition or edge version immediately.

## 7. Test matrix

### Unit tests

- SQL tuple parsing and allowlisting.
- Category and location mapping completeness.
- Deterministic slug generation.
- Import idempotency.
- Trust and indexability states.
- Legacy route disposition resolution.
- CloudFront query parsing and URI rewrite.
- Lambda 301, 404, 410, 503, and 200 behavior.
- Sitemap exclusion/inclusion.

### Integration tests

- Synthetic legacy dump to disposable PostgreSQL.
- Listing plus images import and rerun.
- Legacy ID to canonical target after slug change.
- Duplicate merge with multiple legacy routes.
- Database unavailable during metadata rendering.
- CloudFront-style request event through viewer function and Lambda handler.

### Local end-to-end tests

- Browser and Googlebot HTML for verified, unverified, inactive, missing, and merged listings.
- Recovered diaspora country/city browse behavior, including Vaughan.
- Claim flow for a legacy record.
- Image loading through production-style S3 URLs.
- React hydration over prerendered listing HTML.

### Production smoke tests

- `https://persianpages.com/`
- One current verified listing.
- One restored verified legacy listing.
- One eligible browse hub.
- One old `listings.php?listing_id=...` URL.
- One old country URL.
- One 410 route.
- One nonexistent URL.
- Root and split sitemaps.

For each applicable route verify status, redirect count, title, canonical, robots, H1, main content, internal links, content length, and body uniqueness.

## 8. Production runbook

1. Confirm main is green and the worktree contains no raw data.
2. Create an RDS snapshot and record its identifier privately.
3. Deploy migration-safety changes only.
4. Verify row counts and application behavior.
5. Deploy additive legacy schema and importer code with no public behavior enabled.
6. Run the local extractor and validator.
7. Review the safe aggregate report and category/location mapping.
8. Upload the private migration package to temporary encrypted S3.
9. Run a one-off ECS dry run and save the aggregate output.
10. Run the one-off apply task.
11. Re-run the importer report and reconcile all expected counts.
12. Delete/expire the private migration package.
13. Review the pilot ten records and upload transformed images.
14. Deploy legacy public behavior and cache-safe edge routing.
15. Set pilot route dispositions; invalidate relevant CloudFront paths.
16. Run the complete production smoke matrix.
17. Activate and verify Wave 1 records.
18. Regenerate/read the sitemap and invalidate sitemap caches.
19. Submit and inspect in Search Console.
20. Monitor canaries, logs, crawl state, and indexing before expanding.

## 9. Rollback plan

Prefer disabling over deletion.

- Set imported listings `isActive = false` by `importBatchId`.
- Set affected `LegacyRoute` records back to `PENDING`.
- Invalidate `/_legacy/*`, old PHP paths, listing targets, and sitemaps.
- Reassociate the previous published Lambda@Edge version if routing/rendering is defective.
- Roll back the CloudFront Function to the previous version if rewrites are defective.
- Keep uploaded images under the batch prefix until the review window ends; delete them only after reconciliation.
- Do not restore the RDS snapshot for an application-only problem. Use it only if data outside the import batch was mutated or lost.
- Preserve the import report and failure evidence for correction before retrying.

## 10. Risks and controls

| Risk | Control |
| --- | --- |
| Stale businesses are presented as current | Hidden-by-default import, explicit verification state, review date, noindex until verified. |
| Private data leaks from the shared dump | Strict table/field allowlist, private manifest, no raw artifacts in Git/CI, aggregate logging only. |
| Production schema loses data | Baseline migrations, reviewed additive SQL, snapshot, remove `db push --accept-data-loss`. |
| Production seed modifies real records | Remove startup seeding; make bootstrap explicit. |
| Legacy query URLs collide in CloudFront cache | Rewrite validated query IDs into internal URI paths before cache lookup. |
| Redirect map goes stale after slug changes | Resolve target through `LegacyRoute` and current listing at request time. |
| Imported pages falsely look fresh | Separate `contentUpdatedAt` and `lastVerifiedAt` from import timestamps. |
| Hundreds of weak pages recreate crawl-quality problems | Pilot and wave gates; sitemap contains verified canonical pages only. |
| Legacy images are corrupt or unsafe | Signature validation, metadata stripping, transcoding, size bounds, manual pilot review. |
| Server/client SEO rules disagree | Server returns authoritative `seoIndexable` and `canonicalPath`. |
| Backend fails while health remains green | Database readiness check plus content-aware external canary. |
| Renderer emits identical HTTP 200 pages | 503 failure semantics and normalized-body hash monitoring. |
| Specific legacy taxonomy creates thin hubs | Keep specific labels on listings; require the normal verified-count threshold for hubs. |

## 11. Definition of done

Technical completion requires all of the following:

- Reviewed Prisma migrations replace production `db push --accept-data-loss`.
- Production startup no longer seeds data.
- 51 selected diaspora records are represented in the import batch without raw private tables.
- No Iran listing, image, or legacy route is represented in the import batch.
- 51 selected legacy listing route keys exist with explicit dispositions.
- Category mapping covers 32/32 selected categories.
- Location mapping covers all 51 selected records across ten diaspora cities.
- The importer is idempotent and reversible by batch.
- Every reviewed old URL returns exactly one correct 301, 410, or controlled pending response.
- No redirect chain points through the homepage or an internal legacy path.
- Unverified listings cannot enter a sitemap.
- Verified pages render equivalent user and Googlebot content.
- Database and metadata failures return 503/noindex.
- Production canaries validate content, not just HTTP status.
- The full production smoke matrix passes from a cold cache.

Recovery success is evaluated over time, not declared at deploy:

- Search Console reads the new sitemap without errors.
- Wave 1 pages are crawled with the intended canonical and no technical exclusion.
- Standalone listing impressions reappear.
- Legacy redirects are recognized and their targets become the reported canonicals.
- Indexing quality remains stable enough to justify Wave 2.
- No soft-404, duplicate, identical-body, or renderer-failure pattern returns.

## 12. Recommended pull-request sequence

1. **PR 1 — Database and deployment safety:** migration baseline, remove production seed/db-push, CI validation.
2. **PR 2 — Legacy schema and trust model:** additive fields, `LegacyRoute`, authoritative server eligibility.
3. **PR 3 — Extractor, validator, and importer:** synthetic fixtures, category/city maps, image pipeline, dry-run reports.
4. **PR 4 — Diaspora taxonomy and location support:** Vaughan, mapping parity, legacy labels.
5. **PR 5 — Listing UI and metadata:** historical status, verification display, API-owned indexability, structured data.
6. **PR 6 — Legacy routing:** CloudFront rewrite, metadata resolution, Lambda redirects and tests.
7. **PR 7 — Failure semantics and monitoring:** readiness, 503 handling, canary, alarms, post-deploy smoke tests.
8. **Operational change — Staged import:** private transfer, ECS dry run/apply, reconciliation, pilot review.
9. **PR 8 — Wave 1 activation data/config:** reviewed route dispositions and any final editorial/location updates.
10. **Operational change — Search Console rollout:** sitemap submission, inspections, monitoring, expansion gate.

Each PR should be independently deployable or protected by data state so partially completed work does not publish legacy pages accidentally.
