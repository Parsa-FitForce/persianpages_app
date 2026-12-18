# Prisma Production Baseline Runbook

Status: required before the first migration-based backend deployment
Baseline: `20261217000000_baseline`

## Purpose

PersianPages originally used `prisma db push` and has no production migration history. The baseline migration represents the schema that already exists. It is executed normally on a new database, but it must be **marked as applied**, not executed, on the existing production database.

Do not merge or deploy the startup change until every pre-deployment gate below has passed. Never add `migrate resolve` to normal container startup: resolving a migration without first proving schema equivalence can hide drift.

## Pre-deployment gates

1. Confirm the candidate commit contains only the reviewed baseline and startup changes.
2. Create an RDS snapshot and wait until its status is `available`.
3. Record aggregate counts for `User`, `Category`, `Listing`, and `PhoneVerification`. Do not export row contents.
4. Build the candidate for the task definition's declared platform (`linux/amd64`) and push it under a unique, non-`latest` tag without updating the ECS service. Verify the ECR manifest platform before running it. The normal workflow intentionally refuses to build or overwrite `latest` until the baseline gate is opened.
5. Run the candidate image as a one-off task using the production task role, secrets, subnets, and security group. Match the service's network configuration and do not add an inbound path.
6. In that task, prove that the live schema matches the checked-in Prisma schema:

   ```sh
   npx --no-install prisma migrate diff \
     --from-url "$DATABASE_URL" \
     --to-schema-datamodel prisma/schema.prisma \
     --exit-code
   ```

   Exit code `0` with an empty diff is required. Exit code `2`, any SQL output, or any connection error is a stop condition. Investigate the drift; do not mark the baseline applied.

7. In a second one-off task from the exact same image, record the baseline without running its table-creation SQL:

   ```sh
   npx --no-install prisma migrate resolve \
     --applied 20261217000000_baseline
   npx --no-install prisma migrate status
   ```

8. Confirm `migrate status` reports the database up to date and the migration row is successful.
9. Set the GitHub Actions repository variable `PRISMA_BASELINE_20261217_RESOLVED` to exactly `true`.
10. Run the normal deployment workflow. It may now update `latest` and deploy the candidate commit. Container startup runs only `prisma migrate deploy`; it does not run `db push` or seed data.
11. Verify service stability, readiness, aggregate row counts, one known listing, one browse page, sitemap responses, and rendered crawler HTML before declaring the deployment complete.

## December 17, 2026 execution record

- Encrypted snapshot `persianpages-pre-prisma-baseline-d1b8511-20261217` reached `available` before database access.
- Candidate commit `d1b8511` was pushed under a non-`latest` tag. An initial ARM64 image failed at process startup on the x86_64 Fargate runtime and never accessed the database. The replacement manifest was verified as `linux/amd64` before retrying.
- The live schema comparison returned `No difference detected`.
- Before and after baseline resolution, aggregate counts were identical: 336 users, 10 categories, 1,511 listings, and 3 phone-verification rows.
- Prisma marked `20261217000000_baseline` applied and then reported `Database schema is up to date!`.

## Fresh-database verification

For CI and disposable local databases, apply the baseline normally:

```sh
cd server
npm run db:validate
npm run db:deploy
npm run db:deploy
```

The first deploy creates the schema. The second must report no pending migrations.

## Rollback

The baseline resolution adds only Prisma migration metadata; it does not alter application tables. If the application fails after deployment, roll back the ECS image and investigate. Restore the RDS snapshot only when a confirmed database mutation requires it; do not restore it merely because the application image failed.

Before retrying, inspect `_prisma_migrations`, retain the failed task logs, and compare aggregate row counts with the pre-deployment record.
