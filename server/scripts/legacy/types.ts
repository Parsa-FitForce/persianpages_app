export const LEGACY_SOURCE = 'persianpages.com' as const;
export const DEFAULT_IMPORT_BATCH = 'persianpages-diaspora-v1-2023-08-31';
export const EXCLUDED_LEGACY_COUNTRY_CODES = ['IR'] as const;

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

export const MODERN_CATEGORY_SLUGS = [
  'restaurant',
  'grocery',
  'services',
  'real-estate',
  'legal',
  'medical',
  'beauty',
  'automotive',
  'education',
  'financial',
] as const;

export type ModernCategorySlug = (typeof MODERN_CATEGORY_SLUGS)[number];

export interface LegacyPrimaryCategory extends LegacyCategory {
  modernCategorySlug: ModernCategorySlug;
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
  primaryCategory: LegacyPrimaryCategory;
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
  sourceApprovedListings: number;
  excludedListings: number;
  selectedListings: number;
  uniqueSelectedLegacyIds: number;
  sourceSitemapIds: number;
  sourceSitemapIdsMatched: number;
  selectedSitemapIds: number;
  selectedSitemapIdsMatched: number;
  selectedPrimaryCategories: number;
  imageRows: number;
  selectedImageRows: number;
  selectedListingsWithImageRows: number;
  selectedListingsWithImages: number;
  acceptedImages: number;
  rejectedImages: number;
  deduplicatedImages: number;
}

export interface LegacyManifest {
  schemaVersion: 2;
  batchId: string;
  source: {
    site: typeof LEGACY_SOURCE;
    dumpSha256: string;
    sitemapSha256: string;
  };
  selection: {
    status: 'approved';
    excludedCountryCodes: string[];
  };
  counts: LegacyExtractionCounts;
  sitemapLegacyIds: number[];
  listings: LegacyListingManifestRecord[];
}

export interface LegacyExpectedCounts {
  listingRows: number;
  sourceApprovedListings: number;
  excludedListings: number;
  selectedListings: number;
  uniqueSelectedLegacyIds: number;
  sourceSitemapIds: number;
  sourceSitemapIdsMatched: number;
  selectedSitemapIds: number;
  selectedSitemapIdsMatched: number;
  selectedPrimaryCategories: number;
  imageRows: number;
  selectedImageRows: number;
  selectedListingsWithImageRows: number;
  selectedListingsWithImages: number;
  acceptedImages: number;
  rejectedImages: number;
  deduplicatedImages: number;
}

export const EXPECTED_LEGACY_COUNTS: LegacyExpectedCounts = {
  listingRows: 672,
  sourceApprovedListings: 424,
  excludedListings: 373,
  selectedListings: 51,
  uniqueSelectedLegacyIds: 51,
  sourceSitemapIds: 424,
  sourceSitemapIdsMatched: 424,
  selectedSitemapIds: 51,
  selectedSitemapIdsMatched: 51,
  selectedPrimaryCategories: 32,
  imageRows: 585,
  selectedImageRows: 47,
  selectedListingsWithImageRows: 20,
  selectedListingsWithImages: 20,
  acceptedImages: 47,
  rejectedImages: 0,
  deduplicatedImages: 0,
};

export interface LegacySafeReport {
  schemaVersion: 2;
  batchId: string;
  source: {
    site: typeof LEGACY_SOURCE;
    dumpSha256: string;
    sitemapSha256: string;
  };
  selection: {
    status: 'approved';
    excludedCountryCodes: string[];
  };
  manifestSha256: string;
  counts: LegacyExtractionCounts;
  countries: Array<{ code: string; nameEn: string; nameFa: string; count: number }>;
  cities: Array<{
    countryCode: string;
    slug: string;
    nameEn: string;
    nameFa: string;
    count: number;
  }>;
  primaryCategories: Array<{
    legacyId: number;
    nameEn: string;
    nameFa: string;
    modernCategorySlug: ModernCategorySlug;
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
