export const LEGACY_SOURCE = 'persianpages.com' as const;
export const DEFAULT_IMPORT_BATCH = 'persianpages-v1-2023-08-31';

export const LEGACY_TABLES = [
  'LISTINGS',
  'BUSINESS_CATEGORIES',
  'CITIES',
  'COUNTIRIES',
  'IMAGES',
] as const;

export type LegacyTable = (typeof LEGACY_TABLES)[number];
export type SqlValue = string | null | Buffer;

export interface MysqlDumpRow {
  table: LegacyTable;
  columns: readonly string[];
  values: readonly SqlValue[];
  statementLine: number;
  rowNumber: number;
}

export interface MysqlDumpSummary {
  bytesRead: number;
  sourceSha256: string | null;
  statementsRead: number;
  ignoredStatements: number;
  rowsByTable: Partial<Record<LegacyTable, number>>;
}

export interface LegacyCategory {
  legacyId: number;
  nameEn: string;
  nameFa: string;
}

export interface LegacyCity {
  countryCode: string;
  nameEn: string;
  nameFa: string;
  parentNameEn: string | null;
  parentNameFa: string | null;
  slug: string;
}

export interface LegacyCountry {
  code: string;
  slug: string;
  nameEn: string;
  nameFa: string;
}

export type LegacyImageRole = 'logo' | 'photo';

export interface LegacyImageAsset {
  role: LegacyImageRole;
  sequence: number;
  sourceSha256: string;
  sha256: string;
  storageKey: string;
  width: number;
  height: number;
  bytes: number;
  format: 'webp';
}

export interface LegacyListingManifestRecord {
  legacySource: typeof LEGACY_SOURCE;
  legacyRecordId: number;
  status: 'approved';
  title: string;
  titleFa: string | null;
  titleEn: string | null;
  description: string | null;
  descriptionEn: string | null;
  phone: string | null;
  phoneExtension: string | null;
  alternatePhone: string | null;
  alternatePhoneExtension: string | null;
  website: string | null;
  address: string | null;
  unit: string | null;
  postalCode: string | null;
  country: LegacyCountry;
  city: LegacyCity;
  latitude: number | null;
  longitude: number | null;
  primaryCategory: LegacyCategory;
  additionalCategories: LegacyCategory[];
  legacyAlias: string | null;
  legacyAddedAt: string | null;
  legacyUpdatedAt: string | null;
  contentUpdatedAt: string | null;
  slugCandidate: string;
  images: LegacyImageAsset[];
}

export interface LegacyExtractionCounts {
  listingRows: number;
  approvedListings: number;
  uniqueApprovedLegacyIds: number;
  sitemapIds: number;
  sitemapIdsMatched: number;
  iranListings: number;
  distinctIranCities: number;
  usedPrimaryCategories: number;
  imageRows: number;
  approvedImageRows: number;
  approvedListingsWithImages: number;
  acceptedImages: number;
  rejectedImages: number;
  deduplicatedImages: number;
}

export interface LegacyManifest {
  schemaVersion: 1;
  batchId: string;
  source: {
    site: typeof LEGACY_SOURCE;
    dumpSha256: string;
    sitemapSha256: string;
  };
  counts: LegacyExtractionCounts;
  sitemapLegacyIds: number[];
  listings: LegacyListingManifestRecord[];
}

export interface LegacyExpectedCounts {
  listingRows: number;
  approvedListings: number;
  uniqueApprovedLegacyIds: number;
  sitemapIds: number;
  sitemapIdsMatched: number;
  iranListings: number;
  distinctIranCities: number;
  usedPrimaryCategories: number;
  imageRows: number;
  approvedImageRows: number;
  approvedListingsWithImages: number;
}

export const EXPECTED_LEGACY_COUNTS: LegacyExpectedCounts = {
  listingRows: 672,
  approvedListings: 424,
  uniqueApprovedLegacyIds: 424,
  sitemapIds: 424,
  sitemapIdsMatched: 424,
  iranListings: 373,
  distinctIranCities: 24,
  usedPrimaryCategories: 81,
  imageRows: 585,
  approvedImageRows: 357,
  approvedListingsWithImages: 170,
};

export interface LegacySafeReport {
  schemaVersion: 1;
  batchId: string;
  source: {
    site: typeof LEGACY_SOURCE;
    dumpSha256: string;
    sitemapSha256: string;
  };
  manifestSha256: string;
  counts: LegacyExtractionCounts;
  countries: Array<{ code: string; nameEn: string; nameFa: string; count: number }>;
  iranCities: Array<{ slug: string; nameEn: string; nameFa: string; count: number }>;
  primaryCategories: Array<{
    legacyId: number;
    nameEn: string;
    nameFa: string;
    count: number;
  }>;
  imageRoles: Array<{ role: LegacyImageRole; count: number }>;
  validation: {
    expectedCountsMatched: boolean;
    sitemapParity: boolean;
    deterministicFieldsComplete: boolean;
    safeAggregateOnly: true;
  };
}
