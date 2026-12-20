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
