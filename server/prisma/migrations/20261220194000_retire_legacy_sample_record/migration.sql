-- The historical source contained an approved demonstration record with a
-- sample address, dummy phone number, repeated sample copy, and Flash embed.
-- It is not a real business and must never be public or contribute to browse
-- quality. Keep the row and route targets for provenance, but retire the page
-- and return 410 for each exact legacy route that used to point to it.

UPDATE "Listing"
SET
  "isActive" = false,
  "verificationStatus" = 'RETIRED'::"VerificationStatus",
  "verificationMethod" = 'legacy-retirement:synthetic-source-record',
  "lastVerifiedAt" = NULL,
  "updatedAt" = CURRENT_TIMESTAMP
WHERE
  "source" = 'legacy'
  AND "legacySource" = 'persianpages.com'
  AND "legacyRecordId" = 1022009
  AND "importBatchId" = 'persianpages-diaspora-v1-2023-08-31'
  AND "title" = 'نمونه سرویس فراگیر'
  AND "phone" = '۱۱۱-۲۲۲-۳۳۳۳';

UPDATE "LegacyRoute"
SET
  "disposition" = 'GONE'::"LegacyRouteDisposition",
  "targetPath" = NULL,
  "updatedAt" = CURRENT_TIMESTAMP
WHERE
  "source" = 'persianpages.com'
  AND "targetListingId" IN (
    SELECT "id"
    FROM "Listing"
    WHERE
      "legacySource" = 'persianpages.com'
      AND "legacyRecordId" = 1022009
      AND "verificationStatus" = 'RETIRED'::"VerificationStatus"
  );
