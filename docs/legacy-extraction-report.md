# PersianPages Legacy Extraction Report

Status: passed

Batch: `persianpages-diaspora-v1-2023-08-31`

Validated: December 18, 2026

This is an aggregate-only report. The private manifests, business contact fields, source SQL, and sanitized image files are deliberately excluded from Git.

## Validation result

| Check | Result |
| --- | ---: |
| Historical PersianPages rows parsed | 672 |
| Approved source listings | 424 |
| Iran listings explicitly excluded | 373 |
| Diaspora listings selected | 51 |
| Unique selected legacy IDs | 51 |
| Historical source sitemap IDs matched | 424 / 424 |
| Selected sitemap IDs matched | 51 / 51 |
| Selected countries | 6 |
| Selected cities | 10 |
| Selected primary legacy categories | 32 |
| Historical image rows | 585 |
| Image rows attached to selected listings | 47 |
| Selected listings with images | 20 |
| Images accepted and transcoded | 47 |
| Images rejected | 0 |

The source inventory spans seven countries, but the recovery batch is diaspora-only. Iran's 373 approved rows are excluded from the manifest, selected sitemap IDs, transformed image output, and future importer. The selected inventory contains Canada (26), the United States (20), the United Kingdom (2), and Germany, France, and Sweden (1 each). It covers 10 cities and 32 specific categories. Of the 51 selected records, 44 have a description, 40 an address, 51 a phone, 29 a website, and 20 images. Image roles remain distinguishable in the private manifest: 17 logos and 30 photos.

## Reproducibility

Two clean runs read the SQL dump as a stream, independently decoded and sanitized every approved image, and produced:

- Identical private manifest SHA-256: `1b38e2276f7100382d57bf16feec2203d2872086a79bfd45a8685c539a091a45`
- Identical safe report SHA-256: `bedc3f85be390283ec41d1e7d482020a31fb38a79f27baa0f55d3e52985bd3e2`
- Byte-identical sets of 47 WebP files

The source artifact hashes reproduced the private operator inventory before extraction. The extractor ignored all IranList `AD_*` data and the legacy `USERS`, `BILLS`, and `VISITS` tables. Manifest schema v2 also records the `IR` exclusion policy and fails validation if an Iranian record enters the selected corpus. The retired schema-v1 manifest is rejected.

## Privacy and write safety

The tracked test fixtures are synthetic. The safe report contains no business names, descriptions, phone numbers, street addresses, websites, emails, usernames, passwords, contact-person fields, fax fields, coordinates, visitor data, billing data, or IP addresses.

The import command is still a preview only. It reports 51 listings, 51 routes, and 47 images and refuses `--apply`; database mutation remains blocked until the Milestone 5 importer is implemented and reviewed.
