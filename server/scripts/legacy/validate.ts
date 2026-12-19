import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { assertSafeReport, expectedCountsMatch } from './report.js';
import {
  EXPECTED_LEGACY_COUNTS,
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
  'listingRows', 'approvedListings', 'uniqueApprovedLegacyIds', 'sitemapIds',
  'sitemapIdsMatched', 'iranListings', 'distinctIranCities', 'usedPrimaryCategories',
  'imageRows', 'approvedImageRows', 'approvedListingsWithImages', 'acceptedImages',
  'rejectedImages', 'deduplicatedImages',
] as const;

const LISTING_KEYS = [
  'legacySource', 'legacyRecordId', 'status', 'title', 'titleFa', 'titleEn',
  'description', 'descriptionEn', 'phone', 'phoneExtension', 'alternatePhone',
  'alternatePhoneExtension', 'website', 'address', 'unit', 'postalCode', 'country',
  'city', 'latitude', 'longitude', 'primaryCategory', 'additionalCategories',
  'legacyAlias', 'legacyAddedAt', 'legacyUpdatedAt', 'contentUpdatedAt',
  'slugCandidate', 'images',
] as const;

export function validateManifest(
  manifest: LegacyManifest,
  options: { strictExpectedCounts?: boolean; expected?: LegacyExpectedCounts } = {},
): LegacyValidationResult {
  assertExactKeys(manifest, ['schemaVersion', 'batchId', 'source', 'counts', 'sitemapLegacyIds', 'listings'], 'Manifest');
  assertExactKeys(manifest.source, ['site', 'dumpSha256', 'sitemapSha256'], 'Manifest source');
  assertExactKeys(manifest.counts, COUNT_KEYS, 'Manifest counts');
  if (manifest.schemaVersion !== 1) throw new Error('Unsupported legacy manifest schema');
  if (!manifest.batchId || !manifest.source.dumpSha256 || !manifest.source.sitemapSha256) {
    throw new Error('Legacy manifest is missing source provenance');
  }
  if (manifest.listings.length !== manifest.counts.approvedListings) {
    throw new Error('Approved listing count does not match manifest rows');
  }

  const ids = new Set<number>();
  const slugs = new Set<string>();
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
      ['legacyId', 'nameEn', 'nameFa'],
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
    ids.add(listing.legacyRecordId);
    if (!listing.title || !listing.country.code || !listing.city.slug || !listing.primaryCategory.nameFa) {
      throw new Error(`Listing ${listing.legacyRecordId} is missing a deterministic required field`);
    }
    if (!listing.slugCandidate || slugs.has(listing.slugCandidate)) {
      throw new Error(`Listing ${listing.legacyRecordId} has a missing or duplicate slug candidate`);
    }
    slugs.add(listing.slugCandidate);
    for (const image of listing.images) {
      assertExactKeys(
        image,
        ['role', 'sequence', 'sourceSha256', 'sha256', 'storageKey', 'width', 'height', 'bytes', 'format'],
        `Listing ${listing.legacyRecordId} image`,
      );
      const prefix = `uploads/legacy/${listing.legacyRecordId}/`;
      if (!image.storageKey.startsWith(prefix) || !image.storageKey.endsWith(`${image.sha256}.webp`)) {
        throw new Error(`Listing ${listing.legacyRecordId} has an invalid deterministic image key`);
      }
    }
  }

  const sitemapIds = new Set(manifest.sitemapLegacyIds);
  if (sitemapIds.size !== manifest.sitemapLegacyIds.length) {
    throw new Error('Manifest contains duplicate sitemap IDs');
  }
  const sitemapParity = sitemapIds.size === ids.size && [...sitemapIds].every((id) => ids.has(id));
  if (!sitemapParity) throw new Error('Approved listings and old sitemap IDs do not match exactly');
  if (manifest.counts.uniqueApprovedLegacyIds !== ids.size) {
    throw new Error('Unique approved ID count is inconsistent');
  }

  const expected = options.expected ?? EXPECTED_LEGACY_COUNTS;
  const countsMatched = expectedCountsMatch(manifest, expected);
  if (options.strictExpectedCounts !== false && !countsMatched) {
    const mismatches = Object.entries(expected)
      .filter(([key, value]) => manifest.counts[key as keyof LegacyExpectedCounts] !== value)
      .map(([key, value]) => `${key}: expected ${value}, received ${manifest.counts[key as keyof LegacyExpectedCounts]}`);
    throw new Error(`Legacy validation count mismatch: ${mismatches.join('; ')}`);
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
