# Legacy Extraction Runbook

Use this runbook only with the protected PersianPages recovery artifacts. Never place the SQL dump, cPanel archive, private manifest, or extracted images in Git or CI.

## Preconditions

1. Confirm the source files are on encrypted local storage.
2. Recompute both SHA-256 hashes and compare them with `.private/recovery-source-hashes.md`.
3. Confirm `git check-ignore` reports that `.private/`, SQL files, ZIP files, manifests, and recovery images are ignored.
4. Install the locked server dependencies with `npm ci`.

## Extract

From `server/`:

```bash
npm run legacy:extract -- \
  --dump /secure/path/shared-database.sql \
  --archive /secure/path/persianpages.com.zip \
  --archive-entry public_html/sitemap.xml \
  --output ../.private/legacy/persianpages-diaspora-v1-2023-08-31/run-a/manifest.json \
  --report ../.private/legacy/persianpages-diaspora-v1-2023-08-31/run-a/report.json \
  --images ../.private/legacy/persianpages-diaspora-v1-2023-08-31/run-a/images
```

The command performs two streaming passes over the dump. It emits rows only from `LISTINGS`, `BUSINESS_CATEGORIES`, `CITIES`, `COUNTIRIES`, and `IMAGES`; all other tables are skipped without being buffered. It validates all 424 approved source IDs against the historical sitemap, then excludes country code `IR` before resolving the selected corpus or extracting images. It fails on duplicate IDs, an Iranian record in the selected manifest, unknown selected countries/cities/categories, invalid required fields, sitemap mismatches, or any expected-count mismatch.

## Validate independently

```bash
npm run legacy:validate -- \
  ../.private/legacy/persianpages-diaspora-v1-2023-08-31/run-a/manifest.json \
  ../.private/legacy/persianpages-diaspora-v1-2023-08-31/run-a/report.json
```

Expected headline values are 424 approved source listings, 373 explicitly excluded Iran listings, 51 selected diaspora listings, 51/51 selected sitemap IDs, 32 primary categories, and 47 selected image rows.

Validate location parity before import work:

```bash
npm run locations:parity
```

This checks all server and client country/city entries and the Vaughan/Van country-aware reverse lookup. Schema-v1 manifests containing the former 424-row scope must fail validation and must not be imported.

## Reproducibility gate

Run the extraction again into a separate `run-b` directory. Both manifest files must have the same SHA-256, both safe reports must match, and `diff -qr` over the two image directories must return no differences.

## Import dry run

```bash
DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:55432/persianpages_import_test?schema=public' \
npm run legacy:import -- \
  --dry-run \
  --manifest ../.private/legacy/persianpages-diaspora-v1-2023-08-31/run-a/manifest.json \
  --images ../.private/legacy/persianpages-diaspora-v1-2023-08-31/run-a/images \
  --local-upload-root /tmp/persianpages-import-uploads
```

The reviewed production manifest must report exactly 51 listing creates, 59 route creates (51 listing IDs, 2 aliases, and 6 country entry points), and 47 image uploads. A dry run performs no database or object writes. Any protected listing/route, unknown category, Iran record, missing image, changed hash, noncanonical manifest, or unexpected source count stops the run.

Never point a write-enabled local command at production. Apply/resume is gated by the exact batch ID, exact manifest SHA-256, `LEGACY_IMPORT_WRITE_ENABLED=I_UNDERSTAND`, and—when `NODE_ENV=production`—`LEGACY_IMPORT_PRODUCTION_ENABLED=I_UNDERSTAND_PRODUCTION`.

## Production transfer and staged import

The production image includes `scripts/legacy/import.js` only for one-off ECS tasks. It is not run by application startup. Transfer only the validated private manifest and transformed WebP directory to the Terraform-managed `legacy_migration_bucket_name`; that bucket blocks all public access, encrypts objects at rest, and expires objects after three days. Never use the public uploads bucket as the source.

Use the same public subnets and security group as the production ECS service and set `assignPublicIp=ENABLED` for the one-off Fargate task. In the current VPC topology, disabling the public task IP prevents the execution role from reaching ECR and Secrets Manager; the task then fails during resource initialization before the container or importer starts. Always inspect `stopCode`, `stoppedReason`, container exit code, and image digest before treating a task as an importer result.

Use a unique, nonsecret prefix and preserve this exact layout:

```text
<prefix>/manifest.json
<prefix>/images/<legacy-record-id>/<sha256>.webp
```

Run the one-off task first with `--dry-run --source-bucket <private-bucket> --source-prefix <prefix>`. Its task role can read that private source and write only transformed images to the existing uploads bucket. Confirm the dry-run result is 51 creates, 59 routes, 47 uploads, zero protected rows, and `databaseWritesEnabled: false`.

Then run the same immutable image and source with:

```text
--apply
--batch persianpages-diaspora-v1-2023-08-31
--confirm-sha <reviewed-manifest-sha256>
```

and both write-confirmation environment variables. The after-state must be 51 unchanged staged listings, 59 unchanged pending routes, and 47 existing images. Immediately run `--resume` with the same confirmations; its before-state must also be entirely unchanged, proving idempotency.

Reconcile without private fields:

```bash
node scripts/legacy/import.js \
  --report \
  --batch persianpages-diaspora-v1-2023-08-31
```

Expected staged state: 51 total/51 inactive listings, all 51 `UNVERIFIED`, 47 photo references, and 59 `PENDING` routes. Delete the temporary source prefix after reconciliation; the lifecycle rule is only a backstop. Imported listings remain non-public, unclaimed, unverified, and absent from sitemaps until separately reviewed.

Emergency batch disable is explicit and write-gated:

```text
--disable-batch --batch persianpages-diaspora-v1-2023-08-31
```

It sets every batch listing inactive and every batch route back to `PENDING`; it does not delete audit evidence.
