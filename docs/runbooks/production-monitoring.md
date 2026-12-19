# PersianPages Production Monitoring

This runbook protects against the historical failure mode where unrelated pages returned identical error content with HTTP 200 while status-only checks stayed green.

## Health semantics

- `GET /api/live` checks only that the Node process can answer. The compatibility path `/api/health` has the same behavior.
- `GET /api/ready` performs a bounded PostgreSQL `SELECT 1`. It returns 200 only when the database responds and otherwise returns a generic, non-cacheable 503 without connection details.
- The container health check uses liveness so a temporary dependency failure does not create a restart loop.
- The ALB target check uses readiness so database-disconnected tasks stop receiving public traffic.

Deploy application code containing `/api/ready` before applying an ALB health-check change to that path. After deployment, verify both endpoints directly, then apply the reviewed Terraform plan.

## Content canaries

Run the same production check locally with:

```bash
node scripts/production-smoke.mjs
```

The deployment workflow runs it only after ECS is stable and the CloudFront invalidation has completed. A scheduled workflow repeats it every six hours. It checks:

- database readiness and the root sitemap;
- homepage, one indexable browse hub, one representative listing, one missing URL, and one pending legacy URL;
- normal-browser and Googlebot status, title, canonical, robots, H1, body marker, and normalized body equality;
- body uniqueness across unrelated successful routes;
- raw S3, Prisma, database, and upstream-error signatures;
- internal, search, login, and legacy URLs leaking into the sitemap.

The representative listing is intentionally expected to be `noindex` until a reviewed recovery wave supplies a verified listing. When that changes, update `SMOKE_LISTING_PATH`, `SMOKE_LISTING_TITLE`, and `SMOKE_LISTING_ROBOTS` together.

## CloudWatch alarms

Terraform manages alarms for:

- readiness failures;
- metadata-generation failures;
- sitemap-generation failures;
- unhealthy ALB targets;
- API target 5xx responses;
- elevated CloudFront 5xx rate.

Set `alarm_sns_topic_arn` to an operator-owned SNS topic before relying on alarm delivery. An empty value still creates visible CloudWatch alarms but sends no SNS notification. Do not reuse marketing or customer-email topics. Confirm the destination subscription and test one controlled notification before marking alert delivery complete.

## Failure behavior

- A metadata backend failure must become standalone 503/noindex HTML at the edge, never fallback HTTP 200 content.
- A dynamic sitemap backend failure must return 503, never a homepage-only sitemap.
- A missing or pending legacy route remains a controlled noindex 404.
- Public failure bodies must not contain database messages, hosts, credentials, stack traces, or raw S3 XML.
