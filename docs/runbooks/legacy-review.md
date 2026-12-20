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
