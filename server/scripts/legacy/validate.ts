import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { assertSafeReport, expectedCountsMatch } from './report.js';
import {
  DEFAULT_IMPORT_BATCH,
  EXCLUDED_LEGACY_COUNTRY_CODES,
  EXPECTED_LEGACY_COUNTS,
  LEGACY_SOURCE,
  MODERN_CATEGORY_SLUGS,
  type LegacyExpectedCounts,
  type LegacyManifest,
  type LegacySafeReport,
} from './types.js';

export interface LegacyValidationResult {
  manifestSha256: string;
  expectedCountsMatched: boolean;
  sitemapParity: boolean;
  deterministicFieldsComplete: boolean;
}

function assertExactKeys(value: unknown, expected: readonly string[], label: string): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  const keys = Object.keys(value).sort();
  const allowed = [...expected].sort();
  if (keys.length !== allowed.length || keys.some((key, index) => key !== allowed[index])) {
    throw new Error(`${label} does not match the allowlisted shape`);
  }
}

const COUNT_KEYS = [
  'listingRows', 'sourceApprovedListings', 'excludedListings', 'selectedListings',
  'uniqueSelectedLegacyIds', 'sourceSitemapIds', 'sourceSitemapIdsMatched',
  'selectedSitemapIds', 'selectedSitemapIdsMatched', 'selectedPrimaryCategories',
  'imageRows', 'selectedImageRows', 'selectedListingsWithImageRows',
  'selectedListingsWithImages', 'acceptedImages', 'rejectedImages', 'deduplicatedImages',
] as const;

const LISTING_KEYS = [
  'legacySource', 'legacyRecordId', 'status', 'title', 'titleFa', 'titleEn',
  'description', 'descriptionEn', 'phone', 'phoneExtension', 'alternatePhone',
  'alternatePhoneExtension', 'website', 'address', 'unit', 'postalCode', 'country',
  'city', 'latitude', 'longitude', 'primaryCategory', 'additionalCategories',
  'legacyAlias', 'legacyAddedAt', 'legacyUpdatedAt', 'contentUpdatedAt',
  'slugCandidate', 'images',
] as const;

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,99}$/;

function assertNullableIsoDate(value: unknown, label: string): void {
  if (value == null) return;
  if (typeof value !== 'string') throw new Error(`${label} must be an ISO date or null`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== value) {
    throw new Error(`${label} must be a canonical ISO date`);
  }
}

export function validateManifest(
  manifest: LegacyManifest,
  options: { strictExpectedCounts?: boolean; expected?: LegacyExpectedCounts } = {},
): LegacyValidationResult {
  assertExactKeys(
    manifest,
    ['schemaVersion', 'batchId', 'source', 'selection', 'counts', 'sitemapLegacyIds', 'listings'],
    'Manifest',
  );
  assertExactKeys(manifest.source, ['site', 'dumpSha256', 'sitemapSha256'], 'Manifest source');
  assertExactKeys(manifest.selection, ['status', 'excludedCountryCodes'], 'Manifest selection');
  assertExactKeys(manifest.counts, COUNT_KEYS, 'Manifest counts');
  if (manifest.schemaVersion !== 2) throw new Error('Unsupported legacy manifest schema');
  if (manifest.source.site !== LEGACY_SOURCE) throw new Error('Unexpected legacy source site');
  if (!manifest.batchId || !manifest.source.dumpSha256 || !manifest.source.sitemapSha256) {
    throw new Error('Legacy manifest is missing source provenance');
  }
  if (
    !SHA256_PATTERN.test(manifest.source.dumpSha256)
    || !SHA256_PATTERN.test(manifest.source.sitemapSha256)
  ) {
    throw new Error('Legacy manifest source hashes are invalid');
  }
  if (
    manifest.selection.status !== 'approved'
    || JSON.stringify(manifest.selection.excludedCountryCodes) !== JSON.stringify(EXCLUDED_LEGACY_COUNTRY_CODES)
  ) {
    throw new Error('Legacy manifest selection policy is not the diaspora-only allowlist');
  }
  if (manifest.listings.length !== manifest.counts.selectedListings) {
    throw new Error('Selected listing count does not match manifest rows');
  }
  for (const key of COUNT_KEYS) {
    if (!Number.isSafeInteger(manifest.counts[key]) || manifest.counts[key] < 0) {
      throw new Error(`Manifest count ${key} must be a non-negative integer`);
    }
  }
  if (
    manifest.counts.sourceApprovedListings
    !== manifest.counts.selectedListings + manifest.counts.excludedListings
  ) {
    throw new Error('Source, selected, and excluded listing counts are inconsistent');
  }
  if (
    manifest.counts.selectedImageRows
    !== manifest.counts.acceptedImages
      + manifest.counts.rejectedImages
      + manifest.counts.deduplicatedImages
    || manifest.counts.selectedListingsWithImageRows > manifest.counts.selectedListings
  ) {
    throw new Error('Selected image outcome counts are inconsistent');
  }

  const ids = new Set<number>();
  const slugs = new Set<string>();
  const imageKeys = new Set<string>();
  for (const listing of manifest.listings) {
    assertExactKeys(listing, LISTING_KEYS, `Listing ${listing.legacyRecordId}`);
    assertExactKeys(listing.country, ['code', 'slug', 'nameEn', 'nameFa'], `Listing ${listing.legacyRecordId} country`);
    assertExactKeys(
      listing.city,
      ['countryCode', 'nameEn', 'nameFa', 'parentNameEn', 'parentNameFa', 'slug'],
      `Listing ${listing.legacyRecordId} city`,
    );
    assertExactKeys(
      listing.primaryCategory,
      ['legacyId', 'nameEn', 'nameFa', 'modernCategorySlug'],
      `Listing ${listing.legacyRecordId} primary category`,
    );
    listing.additionalCategories.forEach((category, index) => assertExactKeys(
      category,
      ['legacyId', 'nameEn', 'nameFa'],
      `Listing ${listing.legacyRecordId} additional category ${index}`,
    ));
    if (ids.has(listing.legacyRecordId)) {
      throw new Error(`Duplicate approved legacy ID ${listing.legacyRecordId}`);
    }
    if (
      listing.legacySource !== LEGACY_SOURCE
      || listing.status !== 'approved'
      || !Number.isSafeInteger(listing.legacyRecordId)
      || listing.legacyRecordId <= 0
    ) {
      throw new Error('Listing provenance is invalid');
    }
    ids.add(listing.legacyRecordId);
    if (manifest.selection.excludedCountryCodes.includes(listing.country.code)) {
      throw new Error(`Listing ${listing.legacyRecordId} belongs to an excluded country`);
    }
    if (!MODERN_CATEGORY_SLUGS.includes(listing.primaryCategory.modernCategorySlug)) {
      throw new Error(`Listing ${listing.legacyRecordId} has an invalid modern category mapping`);
    }
    if (
      typeof listing.title !== 'string'
      || !listing.title
      || !listing.country.code
      || !listing.city.slug
      || listing.city.countryCode !== listing.country.code
      || !listing.primaryCategory.nameFa
    ) {
      throw new Error(`Listing ${listing.legacyRecordId} is missing a deterministic required field`);
    }
    if (!SLUG_PATTERN.test(listing.slugCandidate) || slugs.has(listing.slugCandidate)) {
      throw new Error(`Listing ${listing.legacyRecordId} has a missing or duplicate slug candidate`);
    }
    slugs.add(listing.slugCandidate);
    if (
      listing.latitude != null
      && (typeof listing.latitude !== 'number'
        || !Number.isFinite(listing.latitude)
        || listing.latitude < -90
        || listing.latitude > 90)
    ) {
      throw new Error(`Listing ${listing.legacyRecordId} has an invalid latitude`);
    }
    if (
      listing.longitude != null
      && (typeof listing.longitude !== 'number'
        || !Number.isFinite(listing.longitude)
        || listing.longitude < -180
        || listing.longitude > 180)
    ) {
      throw new Error(`Listing ${listing.legacyRecordId} has an invalid longitude`);
    }
    assertNullableIsoDate(listing.legacyAddedAt, `Listing ${listing.legacyRecordId} added date`);
    assertNullableIsoDate(listing.legacyUpdatedAt, `Listing ${listing.legacyRecordId} updated date`);
    assertNullableIsoDate(listing.contentUpdatedAt, `Listing ${listing.legacyRecordId} content date`);
    for (const image of listing.images) {
      assertExactKeys(
        image,
        ['role', 'sequence', 'sourceSha256', 'sha256', 'storageKey', 'width', 'height', 'bytes', 'format'],
        `Listing ${listing.legacyRecordId} image`,
      );
      const prefix = `uploads/legacy/${listing.legacyRecordId}/`;
      if (
        !SHA256_PATTERN.test(image.sourceSha256)
        || !SHA256_PATTERN.test(image.sha256)
        || image.storageKey !== `${prefix}${image.sha256}.webp`
        || imageKeys.has(image.storageKey)
        || !Number.isSafeInteger(image.sequence)
        || image.sequence < 0
        || !Number.isSafeInteger(image.width)
        || image.width <= 0
        || image.width > 1600
        || !Number.isSafeInteger(image.height)
        || image.height <= 0
        || image.height > 1600
        || !Number.isSafeInteger(image.bytes)
        || image.bytes <= 0
        || image.bytes > 2 * 1024 * 1024
        || !['logo', 'photo'].includes(image.role)
        || image.format !== 'webp'
      ) {
        throw new Error(`Listing ${listing.legacyRecordId} has an invalid deterministic image key`);
      }
      imageKeys.add(image.storageKey);
    }
  }

  const sitemapIds = new Set(manifest.sitemapLegacyIds);
  if (sitemapIds.size !== manifest.sitemapLegacyIds.length) {
    throw new Error('Manifest contains duplicate sitemap IDs');
  }
  const sitemapParity = sitemapIds.size === ids.size && [...sitemapIds].every((id) => ids.has(id));
  if (!sitemapParity) throw new Error('Selected listings and selected sitemap IDs do not match exactly');
  if (manifest.counts.uniqueSelectedLegacyIds !== ids.size) {
    throw new Error('Unique selected ID count is inconsistent');
  }
  if (
    manifest.counts.selectedSitemapIds !== sitemapIds.size
    || manifest.counts.selectedSitemapIdsMatched !== ids.size
  ) {
    throw new Error('Selected sitemap counts are inconsistent');
  }
  if (
    manifest.counts.sourceSitemapIds !== manifest.counts.sourceSitemapIdsMatched
    || manifest.counts.sourceSitemapIds !== manifest.counts.sourceApprovedListings
  ) {
    throw new Error('Source sitemap parity counts are inconsistent');
  }
  const primaryCategoryCount = new Set(
    manifest.listings.map((listing) => listing.primaryCategory.legacyId),
  ).size;
  if (manifest.counts.selectedPrimaryCategories !== primaryCategoryCount) {
    throw new Error('Selected primary category count is inconsistent');
  }
  const manifestImageCount = manifest.listings.reduce(
    (total, listing) => total + listing.images.length,
    0,
  );
  const listingsWithImages = manifest.listings.filter((listing) => listing.images.length > 0).length;
  if (
    manifest.counts.acceptedImages !== manifestImageCount
    || manifest.counts.selectedListingsWithImages !== listingsWithImages
    || manifest.counts.selectedListingsWithImageRows < listingsWithImages
  ) {
    throw new Error('Selected manifest image counts are inconsistent');
  }

  const expected = options.expected ?? EXPECTED_LEGACY_COUNTS;
  const countsMatched = expectedCountsMatch(manifest, expected);
  if (options.strictExpectedCounts !== false && !countsMatched) {
    const mismatches = Object.entries(expected)
      .filter(([key, value]) => manifest.counts[key as keyof LegacyExpectedCounts] !== value)
      .map(([key, value]) => `${key}: expected ${value}, received ${manifest.counts[key as keyof LegacyExpectedCounts]}`);
    throw new Error(`Legacy validation count mismatch: ${mismatches.join('; ')}`);
  }
  if (options.strictExpectedCounts !== false && manifest.batchId !== DEFAULT_IMPORT_BATCH) {
    throw new Error('Legacy manifest batch ID is not the reviewed production batch');
  }

  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  return {
    manifestSha256: createHash('sha256').update(serialized).digest('hex'),
    expectedCountsMatched: countsMatched,
    sitemapParity,
    deterministicFieldsComplete: true,
  };
}

async function main(): Promise<void> {
  const manifestPath = process.argv[2];
  const reportPath = process.argv[3];
  if (!manifestPath) {
    throw new Error('Usage: npm run legacy:validate -- <private-manifest.json> [safe-report.json]');
  }
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as LegacyManifest;
  const result = validateManifest(manifest);
  if (reportPath) {
    const report = JSON.parse(await readFile(reportPath, 'utf8')) as LegacySafeReport;
    assertSafeReport(report);
    if (report.manifestSha256 !== result.manifestSha256) {
      throw new Error('Safe report does not match the private manifest hash');
    }
  }
  console.log(JSON.stringify({ counts: manifest.counts, ...result }, null, 2));
}

if (/[/\\]validate\.(?:ts|js)$/.test(process.argv[1] || '')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy validation failed');
    process.exitCode = 1;
  });
}
