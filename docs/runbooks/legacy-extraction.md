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
  --output ../.private/legacy/persianpages-v1-2023-08-31/run-a/manifest.json \
  --report ../.private/legacy/persianpages-v1-2023-08-31/run-a/report.json \
  --images ../.private/legacy/persianpages-v1-2023-08-31/run-a/images
```

The command performs two streaming passes over the dump. It emits rows only from `LISTINGS`, `BUSINESS_CATEGORIES`, `CITIES`, `COUNTIRIES`, and `IMAGES`; all other tables are skipped without being buffered. It fails on duplicate IDs, unknown countries/cities/categories, invalid required fields, sitemap mismatches, or any expected-count mismatch.

## Validate independently

```bash
npm run legacy:validate -- \
  ../.private/legacy/persianpages-v1-2023-08-31/run-a/manifest.json \
  ../.private/legacy/persianpages-v1-2023-08-31/run-a/report.json
```

Expected headline values are 424 approved listings, 424 matched sitemap IDs, 373 Iran listings, 24 Iran cities, 81 primary categories, and 357 approved image rows.

## Reproducibility gate

Run the extraction again into a separate `run-b` directory. Both manifest files must have the same SHA-256, both safe reports must match, and `diff -qr` over the two image directories must return no differences.

## Import safety

```bash
npm run legacy:import-preview -- \
  ../.private/legacy/persianpages-v1-2023-08-31/run-a/manifest.json
```

This command is intentionally read-only. Passing `--apply` must fail until the reviewed Milestone 5 importer replaces the guard.
