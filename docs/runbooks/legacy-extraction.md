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

## Import safety

```bash
npm run legacy:import-preview -- \
  ../.private/legacy/persianpages-diaspora-v1-2023-08-31/run-a/manifest.json
```

This command is intentionally read-only. Passing `--apply` must fail until the reviewed Milestone 5 importer replaces the guard.
