# Legacy Listing Review

This runbook governs the human-review stage after a legacy batch has been imported inactive. Review does not publish a listing, change a route, or convert historical source data into a current verification claim.

## Safety boundary

- Keep every imported listing inactive, unclaimed, phone-unverified, and `UNVERIFIED` while building the review packet.
- Keep every legacy route `PENDING` until the corrected target has passed page-level QA.
- Store review packets under `.private/`; never commit source contact fields, evidence notes, or proposed corrections.
- Treat a working URL as a lead, not proof. Domains can be parked, repurposed, compromised, or associated with a different location.
- Never infer that a business is current from an old directory alone. `READY_FOR_QA` requires two independent recent sources and at least one authoritative source.
- `READY_FOR_QA` means corrected content is ready for an inactive/noindex preview. It does not mean owner-verified or ready for the sitemap.

## Dispositions

| Disposition | Meaning | Production effect |
| --- | --- | --- |
| `READY_FOR_QA` | Current identity and corrected public fields have sufficient evidence | None |
| `HOLD` | Evidence conflicts, is stale, or is incomplete | None |
| `DUPLICATE` | Another reviewed legacy record represents the same identity | None |
| `RETIRE` | Two independent current sources support closure or an unsafe/obsolete identity | None |

Err toward `HOLD`. A missing website, disconnected phone, or absent search result is not enough by itself to retire a business.

## Evidence requirements

For each source, record its URL, exact UTC check time, source type, and the fields it supports. The review and its evidence must both be no more than 90 days old when the validation command runs.

A `READY_FOR_QA` record must cover:

- identity and current operating status;
- a factual, unique Farsi description of at least 300 characters, matching the listing SEO quality floor;
- current address or explicit service area;
- current E.164 phone number;
- services and appropriate modern category;
- Farsi/Iranian-community relevance;
- current HTTPS website when one will be displayed.

Inspect every inherited image. Include only hashes that clearly belong to the current business and are useful at their available resolution. An empty approved-image list is safer than a stale logo, stock image, or unrelated photo.

## Validate a private pilot packet

```bash
cd server
npm run legacy:review -- \
  --manifest ../.private/legacy/<batch>/run-a/manifest.json \
  --review ../.private/legacy/<batch>/pilot-review.json \
  --pilot-size 10
```

The command validates the private packet against the exact canonical manifest hash and prints aggregate counts only. It has no Prisma client, database URL, image upload, or production-write mode.

Before any later activation tool is used, require a second review of proposed Farsi/English copy, category, location, phone, website, image set, canonical path, and legacy-route disposition. Pilot pages remain noindex during QA.

## Stage reviewed copy without publishing

`legacy:review-stage` applies only `READY_FOR_QA` corrections to the already imported batch. It is not an activation command. Every batch listing must remain inactive, unclaimed, phone-unverified, ownerless, and either `UNVERIFIED` or bound to a prior review-stage hash. Every route must exactly match the manifest-derived key, kind, target, and path and remain `PENDING`. Any mismatch blocks the entire atomic transaction.

Run a local or disposable-database dry run first:

```bash
cd server
DATABASE_URL='<disposable database>' npm run legacy:review-stage -- \
  --dry-run \
  --manifest ../.private/legacy/<batch>/run-a/manifest.json \
  --review ../.private/legacy/<batch>/pilot-review.json \
  --batch <batch> \
  --expected-records 10
```

For production, transfer only the canonical `manifest.json` and private `review.json` to a unique prefix in the Terraform-managed legacy-migration bucket:

```text
<prefix>/manifest.json
<prefix>/review.json
```

The bucket is private, encrypted, blocked from public access, and lifecycle-expired. Run the deployed one-off ECS task with `--dry-run`, `--source-bucket`, `--source-prefix`, the exact batch, and `--expected-records 10`. The pilot must report 3 updates, 0 protected candidates, 51 inactive/unclaimed/phone-unverified/ownerless listings, 0 unsafe listings, 59 pending routes, 0 unsafe routes, and `databaseWritesEnabled: false`.

Apply requires all of the following independent confirmations:

- exact `--confirm-manifest-sha` from the canonical manifest;
- exact `--confirm-review-sha` reported by the dry run;
- `LEGACY_REVIEW_STAGE_WRITE_ENABLED=I_UNDERSTAND`;
- in production, `LEGACY_REVIEW_STAGE_PRODUCTION_ENABLED=I_UNDERSTAND_PRODUCTION`.

After apply, immediately run `--resume` with the same immutable image, source prefix, hashes, and write gates. The resume must report all three candidates unchanged and `updatesApplied: 0`. Then run:

```bash
node scripts/legacy/review-stage.js \
  --report \
  --batch <batch>
```

Expected pilot reconciliation is 51 total listings, 0 active, 0 claimed, 0 phone-verified, 0 owned, 48 `UNVERIFIED`, 3 review-stage `PENDING`, 0 `VERIFIED`, 0 `RETIRED`, and all 59 routes `PENDING`. The three records remain API-inaccessible, absent from every sitemap, unclaimable, and non-indexable. Delete the temporary private S3 prefix after reconciliation.

## Activate reviewed listings

`legacy:review-activate` publishes only records marked `READY_FOR_QA` in the same immutable review packet. It refuses altered staged content, active duplicate identities, missing SEO requirements, non-canonical candidates, changed route structure, any modified non-ready listing, or any route outside its exact pending/activated state. A current external review counts as a rich listing signal, but the existing description, identity, contact, canonical-deduplication, and review-recency requirements still apply.

Run the exact packet against a disposable database first. The pilot dry run must report three activation candidates, three SEO-eligible candidates, zero duplicate conflicts, 48 untouched non-ready listings, and four route changes: three exact listing-ID routes and one reviewed alias. Country routes and every non-ready listing route remain pending.

Production apply requires all of the following independent confirmations:

- exact `--confirm-manifest-sha` from the canonical manifest;
- exact `--confirm-review-sha` from the staged packet;
- `LEGACY_REVIEW_ACTIVATE_WRITE_ENABLED=I_UNDERSTAND`;
- `LEGACY_REVIEW_ACTIVATE_PRODUCTION_ENABLED=I_UNDERSTAND_PRODUCTION`.

After apply, immediately run `--resume` with the same immutable image, source prefix, hashes, and write gates. It must report `listingsActivated: 0`, `routesRedirected: 0`, all three candidates unchanged, and all 59 routes unchanged. Then run:

```bash
node scripts/legacy/review-activate.js \
  --report \
  --batch <batch>
```

Expected reconciliation is 51 total listings, 3 active and externally verified, 48 inactive and `UNVERIFIED`, 0 claimed, 0 phone-verified, 0 owned, 3 sitemap-eligible, 55 pending routes, and 4 exact redirects. Verify each canonical page as a browser and Googlebot, each corresponding legacy URL as one 301 to its canonical page, and all three canonical URLs in the root sitemap. If any check fails, disable the import batch, which returns all batch listings inactive and all batch routes pending, then invalidate the affected listing, legacy, and sitemap paths.

## Publish the remaining batch as noindex previews

`legacy:publish-preview` is the fast publication path for imported diaspora records that have not completed current-business review. It makes safe, non-duplicate records publicly readable while preserving `UNVERIFIED`, unclaimed, ownerless, and phone-unverified state. Those records must remain outside every sitemap and fail standalone SEO eligibility. Reviewed `VERIFIED` records keep their existing status and sitemap eligibility.

The command validates the canonical manifest and current pilot review packet, excludes `DUPLICATE` and `RETIRE` decisions, excludes exact canonical-identity conflicts, leaves country routes pending, and redirects only listing or alias routes whose target is published. Protected state or any newly SEO-eligible preview blocks the entire transaction.

Use the same private S3 packet and exact hashes as the reviewed activation. Run `--dry-run` first. Apply and resume additionally require:

- `LEGACY_PREVIEW_PUBLISH_WRITE_ENABLED=I_UNDERSTAND`;
- `LEGACY_PREVIEW_PUBLISH_PRODUCTION_ENABLED=I_UNDERSTAND_PRODUCTION` in production.

After apply, run `--resume`; it must report zero listing and route changes. Confirm the aggregate report, verify representative preview pages return 200 with `noindex`, verify the reviewed pages remain indexable, and confirm sitemap membership did not increase.

## Promote a reviewed active preview

`legacy:review-promote` is the ongoing-review path after the batch has been published as noindex previews. It atomically replaces only `READY_FOR_QA` preview content with the exact reviewed copy, marks those records externally `VERIFIED`, and makes them eligible for the standalone listing sitemap. A reviewed `DUPLICATE` is made inactive and `RETIRED`; every manifest-owned legacy listing or alias route for that duplicate is retargeted to the direct canonical record in the same packet.

The command checks the complete imported batch, not just the packet. Every listing must remain imported, unclaimed, ownerless, and phone-unverified. Non-reviewed records may only be an untouched `UNVERIFIED` preview, a previously reviewed active record with an exact `legacy-review:<sha256>` method, or an already retired managed record. Every route key and count must still match the manifest. It rejects changed ownership, unknown verification states, missing categories, stale evidence, inactive duplicate targets, active canonical-identity conflicts, non-indexable promoted content, unexpected sitemap eligibility, changed routes, and packets that try to infer closure with `RETIRE`.

Validate the packet without database access, then run a disposable-database integration test:

```bash
cd server
npm run legacy:review -- \
  --manifest ../.private/legacy/<batch>/run-a/manifest.json \
  --review ../.private/legacy/<batch>/<wave>-review.json \
  --pilot-size <packet-record-count>

DATABASE_URL='<allowlisted disposable database>' \
LEGACY_IMPORT_INTEGRATION_TEST_DATABASE=1 \
node --import tsx --test scripts/legacy/importer.integration.test.ts
```

Run the deployed one-off task with `--dry-run`, the private S3 source, exact batch, and exact record count. Review the aggregate before/after totals and require zero protected listings, zero protected routes, zero duplicate conflicts, every ready record SEO-eligible and canonical, every duplicate target active, and zero unexpected newly SEO-eligible records.

Production apply and resume require all four independent confirmations:

- exact `--confirm-manifest-sha` from the canonical manifest;
- exact `--confirm-review-sha` from the immutable private packet;
- `LEGACY_REVIEW_PROMOTE_WRITE_ENABLED=I_UNDERSTAND`;
- `LEGACY_REVIEW_PROMOTE_PRODUCTION_ENABLED=I_UNDERSTAND_PRODUCTION`.

After apply, immediately rerun `--resume` with the same deployed image, source prefix, hashes, and gates. It must report zero promoted listings, zero retired duplicates, zero retargeted routes, and every listing and route unchanged. Run `--report`, delete the temporary private S3 prefix, invalidate listing and sitemap paths, and verify each promoted page as both a browser and Googlebot. Each page must return 200, use its exact self-canonical, omit `noindex`, emit LocalBusiness structured data, and appear once in the listing sitemap. The retired duplicate must be absent from APIs and sitemaps, while its legacy listing/alias URLs must issue one 301 to the surviving canonical page.
