# PersianPages Legacy Extraction Report

Status: passed

Batch: `persianpages-v1-2023-08-31`

Validated: December 18, 2026

This is an aggregate-only report. The private manifests, business contact fields, source SQL, and sanitized image files are deliberately excluded from Git.

## Validation result

| Check | Result |
| --- | ---: |
| Historical PersianPages rows parsed | 672 |
| Approved listings selected | 424 |
| Unique approved legacy IDs | 424 |
| Historical sitemap IDs matched | 424 / 424 |
| Iran listings | 373 |
| Distinct Iran cities | 24 |
| Used primary legacy categories | 81 |
| Historical image rows | 585 |
| Image rows attached to approved listings | 357 |
| Approved listings with images | 170 |
| Images accepted and transcoded | 357 |
| Images rejected | 0 |

The approved inventory spans seven countries. Iran accounts for 373 records; Canada for 26; the United States for 20; the United Kingdom for 2; and Germany, France, and Sweden for 1 each. Image roles remain distinguishable in the private manifest: 155 logos and 202 photos.

## Reproducibility

Two clean runs read the SQL dump as a stream, independently decoded and sanitized every approved image, and produced:

- Identical private manifest SHA-256: `d5fe93fd2ec040cb30f08921af7a1b70ee6d58de9b3b48c739e5b34eedc91e71`
- Identical safe report SHA-256: `17e71ca54d606a33d919cc36734c8c76a0d865c67cbfe0342b82ac286c1bffb6`
- Byte-identical sets of 357 WebP files

The source artifact hashes reproduced the private operator inventory before extraction. The extractor ignored all IranList `AD_*` data and the legacy `USERS`, `BILLS`, and `VISITS` tables.

## Privacy and write safety

The tracked test fixtures are synthetic. The safe report contains no business names, descriptions, phone numbers, street addresses, websites, emails, usernames, passwords, contact-person fields, fax fields, coordinates, visitor data, billing data, or IP addresses.

The Milestone 3 import command is a preview only. It reports aggregate candidate counts and refuses `--apply`; database mutation remains blocked until the Milestone 5 importer is implemented and reviewed.
