import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  LegacyExpectedCounts,
  LegacyManifest,
  LegacySafeReport,
} from './types.js';
import { EXPECTED_LEGACY_COUNTS } from './types.js';

const SENSITIVE_KEYS = new Set([
  'title',
  'titleFa',
  'titleEn',
  'description',
  'descriptionEn',
  'phone',
  'phoneExtension',
  'alternatePhone',
  'alternatePhoneExtension',
  'website',
  'address',
  'unit',
  'postalCode',
  'latitude',
  'longitude',
  'legacyAlias',
  'username',
  'password',
  'email',
  'fax',
  'contactPerson',
]);

function increment<K>(map: Map<K, number>, key: K): void {
  map.set(key, (map.get(key) || 0) + 1);
}

export function expectedCountsMatch(
  manifest: LegacyManifest,
  expected: LegacyExpectedCounts = EXPECTED_LEGACY_COUNTS,
): boolean {
  return Object.entries(expected).every(
    ([key, value]) => manifest.counts[key as keyof LegacyExpectedCounts] === value,
  );
}

export function buildSafeReport(
  manifest: LegacyManifest,
  manifestSha256: string,
  expected: LegacyExpectedCounts = EXPECTED_LEGACY_COUNTS,
): LegacySafeReport {
  const countries = new Map<string, { code: string; nameEn: string; nameFa: string; count: number }>();
  const cities = new Map<string, {
    countryCode: string;
    slug: string;
    nameEn: string;
    nameFa: string;
    count: number;
  }>();
  const categories = new Map<number, {
    legacyId: number;
    nameEn: string;
    nameFa: string;
    modernCategorySlug: LegacyManifest['listings'][number]['primaryCategory']['modernCategorySlug'];
    count: number;
  }>();
  const imageRoles = new Map<'logo' | 'photo', number>();

  for (const listing of manifest.listings) {
    const country = countries.get(listing.country.code) || {
      code: listing.country.code,
      nameEn: listing.country.nameEn,
      nameFa: listing.country.nameFa,
      count: 0,
    };
    country.count += 1;
    countries.set(listing.country.code, country);
    const cityKey = `${listing.country.code}:${listing.city.slug}`;
    const city = cities.get(cityKey) || {
      countryCode: listing.country.code,
      slug: listing.city.slug,
      nameEn: listing.city.nameEn,
      nameFa: listing.city.nameFa,
      count: 0,
    };
    city.count += 1;
    cities.set(cityKey, city);
    const category = categories.get(listing.primaryCategory.legacyId) || {
      ...listing.primaryCategory,
      count: 0,
    };
    category.count += 1;
    categories.set(listing.primaryCategory.legacyId, category);
    for (const image of listing.images) increment(imageRoles, image.role);
  }

  const listingIds = new Set(manifest.listings.map((listing) => listing.legacyRecordId));
  const sitemapParity = manifest.sitemapLegacyIds.length === listingIds.size
    && manifest.sitemapLegacyIds.every((id) => listingIds.has(id));
  const deterministicFieldsComplete = manifest.listings.every(
    (listing) => Boolean(
      listing.primaryCategory
      && listing.country.code
      && listing.city.slug
      && listing.slugCandidate,
    ),
  );

  return {
    schemaVersion: 2,
    batchId: manifest.batchId,
    source: manifest.source,
    selection: manifest.selection,
    manifestSha256,
    counts: manifest.counts,
    countries: [...countries.values()].sort((a, b) => a.code.localeCompare(b.code)),
    cities: [...cities.values()].sort((a, b) => (
      a.countryCode.localeCompare(b.countryCode) || a.slug.localeCompare(b.slug)
    )),
    primaryCategories: [...categories.values()].sort((a, b) => a.legacyId - b.legacyId),
    imageRoles: [...imageRoles.entries()]
      .map(([role, count]) => ({ role, count }))
      .sort((a, b) => a.role.localeCompare(b.role)),
    validation: {
      expectedCountsMatched: expectedCountsMatch(manifest, expected),
      sitemapParity,
      deterministicFieldsComplete,
      safeAggregateOnly: true,
    },
  };
}

function inspectKeys(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(inspectKeys);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key)) throw new Error(`Safe report contains forbidden field ${key}`);
    inspectKeys(child);
  }
}

function assertExactKeys(value: unknown, expected: readonly string[], label: string): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  const keys = Object.keys(value).sort();
  const allowed = [...expected].sort();
  if (keys.length !== allowed.length || keys.some((key, index) => key !== allowed[index])) {
    throw new Error(`${label} contains a non-aggregate field`);
  }
}

export function assertSafeReport(report: LegacySafeReport): void {
  assertExactKeys(
    report,
    ['schemaVersion', 'batchId', 'source', 'selection', 'manifestSha256', 'counts', 'countries', 'cities', 'primaryCategories', 'imageRoles', 'validation'],
    'Safe report',
  );
  assertExactKeys(report.source, ['site', 'dumpSha256', 'sitemapSha256'], 'Safe report source');
  assertExactKeys(report.selection, ['status', 'excludedCountryCodes'], 'Safe report selection');
  if (report.schemaVersion !== 2) throw new Error('Unsupported safe report schema');
  assertExactKeys(
    report.counts,
    ['listingRows', 'sourceApprovedListings', 'excludedListings', 'selectedListings', 'uniqueSelectedLegacyIds', 'sourceSitemapIds', 'sourceSitemapIdsMatched', 'selectedSitemapIds', 'selectedSitemapIdsMatched', 'selectedPrimaryCategories', 'imageRows', 'selectedImageRows', 'selectedListingsWithImageRows', 'selectedListingsWithImages', 'acceptedImages', 'rejectedImages', 'deduplicatedImages'],
    'Safe report counts',
  );
  report.countries.forEach((country) => assertExactKeys(country, ['code', 'nameEn', 'nameFa', 'count'], 'Safe report country'));
  report.cities.forEach((city) => assertExactKeys(
    city,
    ['countryCode', 'slug', 'nameEn', 'nameFa', 'count'],
    'Safe report city',
  ));
  report.primaryCategories.forEach((category) => assertExactKeys(
    category,
    ['legacyId', 'nameEn', 'nameFa', 'modernCategorySlug', 'count'],
    'Safe report category',
  ));
  report.imageRoles.forEach((role) => assertExactKeys(role, ['role', 'count'], 'Safe report image role'));
  assertExactKeys(
    report.validation,
    ['expectedCountsMatched', 'sitemapParity', 'deterministicFieldsComplete', 'safeAggregateOnly'],
    'Safe report validation',
  );
  inspectKeys(report);
  const serialized = JSON.stringify(report);
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(serialized)) {
    throw new Error('Safe report contains an email-like value');
  }
  if (/(?:^|[^0-9])(?:\d{1,3}\.){3}\d{1,3}(?:[^0-9]|$)/.test(serialized)) {
    throw new Error('Safe report contains an IP-address-like value');
  }
  const publicLabels = [
    ...report.countries.flatMap((country) => [country.code, country.nameEn, country.nameFa]),
    ...report.cities.flatMap((city) => [city.countryCode, city.slug, city.nameEn, city.nameFa]),
    ...report.primaryCategories.flatMap((category) => [category.nameEn, category.nameFa]),
  ];
  if (publicLabels.some((label) => /\d{7,}/.test(label))) {
    throw new Error('Safe report contains a phone-like aggregate label');
  }
}

export function serializeDeterministically(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function sha256Text(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function main(): Promise<void> {
  const manifestPath = process.argv[2];
  const outputPath = process.argv[3];
  if (!manifestPath || !outputPath) {
    throw new Error('Usage: npm run legacy:recovery-report -- <private-manifest.json> <safe-report.json>');
  }
  const manifestText = await readFile(manifestPath, 'utf8');
  const manifest = JSON.parse(manifestText) as LegacyManifest;
  const report = buildSafeReport(manifest, sha256Text(manifestText));
  assertSafeReport(report);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, serializeDeterministically(report));
  console.log(JSON.stringify({ outputPath, counts: report.counts, validation: report.validation }, null, 2));
}

if (/[/\\]report\.(?:ts|js)$/.test(process.argv[1] || '')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy report failed');
    process.exitCode = 1;
  });
}
