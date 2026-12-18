-- Additive provenance and verification metadata for controlled legacy imports.
-- Existing listings remain present and default to UNVERIFIED unless an
-- existing first-party trust signal (claim or phone verification) applies.

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('UNVERIFIED', 'PENDING', 'VERIFIED', 'STALE', 'RETIRED');

-- CreateEnum
CREATE TYPE "LegacyRouteDisposition" AS ENUM ('PENDING', 'REDIRECT', 'GONE');

-- AlterTable
ALTER TABLE "Listing"
ADD COLUMN "titleEn" TEXT,
ADD COLUMN "legacySource" TEXT,
ADD COLUMN "legacyRecordId" INTEGER,
ADD COLUMN "legacyCategoryId" INTEGER,
ADD COLUMN "legacyCategoryLabel" TEXT,
ADD COLUMN "legacyAddedAt" TIMESTAMP(3),
ADD COLUMN "legacyUpdatedAt" TIMESTAMP(3),
ADD COLUMN "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
ADD COLUMN "verificationMethod" TEXT,
ADD COLUMN "lastVerifiedAt" TIMESTAMP(3),
ADD COLUMN "contentUpdatedAt" TIMESTAMP(3),
ADD COLUMN "importBatchId" TEXT;

-- CreateTable
CREATE TABLE "LegacyRoute" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "legacyListingId" INTEGER,
    "targetListingId" TEXT,
    "targetPath" TEXT,
    "disposition" "LegacyRouteDisposition" NOT NULL DEFAULT 'PENDING',
    "importBatchId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LegacyRoute_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Listing_legacySource_legacyRecordId_key" ON "Listing"("legacySource", "legacyRecordId");

-- CreateIndex
CREATE INDEX "Listing_legacySource_idx" ON "Listing"("legacySource");

-- CreateIndex
CREATE INDEX "Listing_verificationStatus_idx" ON "Listing"("verificationStatus");

-- CreateIndex
CREATE INDEX "Listing_importBatchId_idx" ON "Listing"("importBatchId");

-- CreateIndex
CREATE UNIQUE INDEX "LegacyRoute_key_key" ON "LegacyRoute"("key");

-- CreateIndex
CREATE UNIQUE INDEX "LegacyRoute_source_legacyListingId_key" ON "LegacyRoute"("source", "legacyListingId");

-- CreateIndex
CREATE INDEX "LegacyRoute_targetListingId_idx" ON "LegacyRoute"("targetListingId");

-- CreateIndex
CREATE INDEX "LegacyRoute_disposition_idx" ON "LegacyRoute"("disposition");

-- CreateIndex
CREATE INDEX "LegacyRoute_importBatchId_idx" ON "LegacyRoute"("importBatchId");

-- CreateIndex
CREATE INDEX "LegacyRoute_source_kind_idx" ON "LegacyRoute"("source", "kind");

-- AddForeignKey
ALTER TABLE "LegacyRoute"
ADD CONSTRAINT "LegacyRoute_targetListingId_fkey"
FOREIGN KEY ("targetListingId") REFERENCES "Listing"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
