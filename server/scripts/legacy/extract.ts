import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  buildCategoryMap,
  categoryFromDumpRow,
  resolveCategory,
  resolvePrimaryCategory,
} from './category-map.js';
import { buildCityMap, cityFromDumpRow, resolveCity, resolveCountry } from './city-map.js';
import { normalizeImageRole, sanitizeLegacyImage } from './image-extractor.js';
import {
  bufferValue,
  columnValue,
  streamMysqlDump,
  stringValue,
} from './mysql-dump-reader.js';
import {
  assignDeterministicSlugs,
  normalizeLegacyDate,
  normalizeLegacyText,
  parseOptionalNumber,
  parseRequiredInteger,
} from './normalize.js';
import { assertSafeReport, buildSafeReport, serializeDeterministically, sha256Text } from './report.js';
import { readLegacySitemap } from './sitemap-reader.js';
import {
  DEFAULT_IMPORT_BATCH,
  EXCLUDED_LEGACY_COUNTRY_CODES,
  LEGACY_SOURCE,
  type LegacyCategory,
  type LegacyCity,
  type LegacyExtractionCounts,
  type LegacyImageAsset,
  type LegacyListingManifestRecord,
  type LegacyManifest,
  type MysqlDumpRow,
} from './types.js';
import { validateManifest } from './validate.js';

type ListingWithoutImagesAndSlug = Omit<LegacyListingManifestRecord, 'images' | 'slugCandidate'>;

interface RawApprovedListing {
  legacyRecordId: number;
  businessName: string | null;
  businessNameFa: string | null;
  businessNameEn: string | null;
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
  cityName: string | null;
  countryCode: string | null;
  latitude: string | null;
  longitude: string | null;
  categoryIds: Array<number | null>;
  legacyAlias: string | null;
  legacyAddedAt: string | null;
  legacyUpdatedAt: string | null;
}

export interface ExtractLegacyOptions {
  dumpPath: string;
  sitemapPath?: string;
  archivePath?: string;
  archiveEntry?: string;
  manifestPath: string;
  reportPath: string;
  imageDirectory: string;
  batchId?: string;
  strictExpectedCounts?: boolean;
  progress?: (message: string) => void;
}

function text(row: MysqlDumpRow, column: string): string | null {
  return stringValue(columnValue(row, column));
}

function optionalInteger(value: string | null, field: string): number | null {
  if (value == null || value.trim() === '') return null;
  return parseRequiredInteger(value, field);
}

function parseApprovedListing(row: MysqlDumpRow): RawApprovedListing | null {
  const status = normalizeLegacyText(text(row, 'status'))?.toLocaleLowerCase('en-US');
  if (status !== 'approved') return null;
  const legacyRecordId = parseRequiredInteger(text(row, 'listing_id'), 'LISTINGS.listing_id');
  return {
    legacyRecordId,
    businessName: normalizeLegacyText(text(row, 'business_name')),
    businessNameFa: normalizeLegacyText(text(row, 'business_name_f')),
    businessNameEn: normalizeLegacyText(text(row, 'business_name_en')),
    description: normalizeLegacyText(text(row, 'description'), { multiline: true }),
    descriptionEn: normalizeLegacyText(text(row, 'description_en'), { multiline: true }),
    phone: normalizeLegacyText(text(row, 'phone_number_1')),
    phoneExtension: normalizeLegacyText(text(row, 'phone_number_1_ext')),
    alternatePhone: normalizeLegacyText(text(row, 'phone_number_2')),
    alternatePhoneExtension: normalizeLegacyText(text(row, 'phone_number_2_ext')),
    website: normalizeLegacyText(text(row, 'website')),
    address: normalizeLegacyText(text(row, 'address')),
    unit: normalizeLegacyText(text(row, 'unit_no')),
    postalCode: normalizeLegacyText(text(row, 'zip')),
    cityName: normalizeLegacyText(text(row, 'city_name')),
    countryCode: normalizeLegacyText(text(row, 'country_code')),
    latitude: text(row, 'latitude'),
    longitude: text(row, 'longitude'),
    categoryIds: [
      optionalInteger(text(row, 'bus_cat_id1'), 'LISTINGS.bus_cat_id1'),
      optionalInteger(text(row, 'bus_cat_id2'), 'LISTINGS.bus_cat_id2'),
      optionalInteger(text(row, 'bus_cat_id3'), 'LISTINGS.bus_cat_id3'),
      optionalInteger(text(row, 'bus_cat_id4'), 'LISTINGS.bus_cat_id4'),
      optionalInteger(text(row, 'bus_cat_id5'), 'LISTINGS.bus_cat_id5'),
      optionalInteger(text(row, 'additional_bus_cat'), 'LISTINGS.additional_bus_cat'),
    ],
    legacyAlias: normalizeLegacyText(text(row, 'url')),
    legacyAddedAt: normalizeLegacyDate(text(row, 'date_added')),
    legacyUpdatedAt: normalizeLegacyDate(text(row, 'date_updated')),
  };
}

function resolveListing(
  raw: RawApprovedListing,
  categoryMap: ReadonlyMap<number, LegacyCategory>,
  cityMap: ReadonlyMap<string, LegacyCity>,
): ListingWithoutImagesAndSlug {
  const country = resolveCountry(raw.countryCode);
  const city = resolveCity(country.code, raw.cityName, cityMap);
  const primaryCategoryId = raw.categoryIds[0];
  if (primaryCategoryId == null) {
    throw new Error(`Listing ${raw.legacyRecordId} has no primary legacy category`);
  }
  const primaryCategory = resolvePrimaryCategory(primaryCategoryId, categoryMap);
  const additionalCategoryIds = [...new Set(raw.categoryIds.slice(1).filter((id): id is number => id != null))]
    .filter((id) => id !== primaryCategoryId);
  const additionalCategories = additionalCategoryIds.map((id) => resolveCategory(id, categoryMap));
  const titleFa = raw.businessNameFa;
  const titleEn = raw.businessNameEn || (titleFa ? raw.businessName : null);
  const title = titleFa || titleEn || raw.businessName;
  if (!title) throw new Error(`Listing ${raw.legacyRecordId} has no business name`);
  const latitude = parseOptionalNumber(raw.latitude, 'LISTINGS.latitude');
  const longitude = parseOptionalNumber(raw.longitude, 'LISTINGS.longitude');
  if (latitude != null && (latitude < -90 || latitude > 90)) {
    throw new Error(`Listing ${raw.legacyRecordId} has an invalid latitude`);
  }
  if (longitude != null && (longitude < -180 || longitude > 180)) {
    throw new Error(`Listing ${raw.legacyRecordId} has an invalid longitude`);
  }

  return {
    legacySource: LEGACY_SOURCE,
    legacyRecordId: raw.legacyRecordId,
    status: 'approved',
    title,
    titleFa,
    titleEn,
    description: raw.description,
    descriptionEn: raw.descriptionEn,
    phone: raw.phone,
    phoneExtension: raw.phoneExtension,
    alternatePhone: raw.alternatePhone,
    alternatePhoneExtension: raw.alternatePhoneExtension,
    website: raw.website,
    address: raw.address,
    unit: raw.unit,
    postalCode: raw.postalCode,
    country,
    city,
    latitude,
    longitude,
    primaryCategory,
    additionalCategories,
    legacyAlias: raw.legacyAlias,
    legacyAddedAt: raw.legacyAddedAt,
    legacyUpdatedAt: raw.legacyUpdatedAt,
    contentUpdatedAt: raw.legacyUpdatedAt || raw.legacyAddedAt,
  };
}

async function listRelativeFiles(directory: string, prefix = ''): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(path.join(directory, prefix), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const files: string[] = [];
  for (const entry of entries) {
    const relative = path.join(prefix, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Legacy image output may not contain symbolic links');
    if (entry.isDirectory()) files.push(...await listRelativeFiles(directory, relative));
    else if (entry.isFile()) files.push(relative);
    else throw new Error('Legacy image output contains an unsupported filesystem entry');
  }
  return files.sort();
}

export async function extractLegacyData(options: ExtractLegacyOptions): Promise<{
  manifest: LegacyManifest;
  manifestSha256: string;
}> {
  const progress = options.progress ?? (() => undefined);
  const categories: LegacyCategory[] = [];
  const cities: LegacyCity[] = [];
  const rawApprovedListings: RawApprovedListing[] = [];
  const allListingIds = new Set<number>();
  let listingRows = 0;

  progress('Streaming approved lookup and listing tables');
  const firstPass = await streamMysqlDump({
    filePath: options.dumpPath,
    tables: ['BUSINESS_CATEGORIES', 'CITIES', 'COUNTIRIES', 'LISTINGS'],
    onRow: (row) => {
      if (row.table === 'BUSINESS_CATEGORIES') {
        categories.push(categoryFromDumpRow(row));
        return;
      }
      if (row.table === 'CITIES') {
        cities.push(cityFromDumpRow(row));
        return;
      }
      if (row.table === 'COUNTIRIES') {
        resolveCountry(text(row, 'country_code'));
        return;
      }
      if (row.table === 'LISTINGS') {
        listingRows += 1;
        const legacyId = parseRequiredInteger(text(row, 'listing_id'), 'LISTINGS.listing_id');
        if (allListingIds.has(legacyId)) throw new Error(`Duplicate legacy listing ID ${legacyId}`);
        allListingIds.add(legacyId);
        const approved = parseApprovedListing(row);
        if (approved) rawApprovedListings.push(approved);
      }
    },
  });
  if (!firstPass.sourceSha256) throw new Error('Source dump hash was not produced');

  const categoryMap = buildCategoryMap(categories);
  const cityMap = buildCityMap(cities);
  const sourceApprovedIds = new Set(rawApprovedListings.map((listing) => listing.legacyRecordId));
  const excludedCountryCodes = new Set<string>(EXCLUDED_LEGACY_COUNTRY_CODES);
  const selectedRawListings = rawApprovedListings.filter((listing) => {
    const country = resolveCountry(listing.countryCode);
    return !excludedCountryCodes.has(country.code);
  });
  const resolvedListings = selectedRawListings
    .map((listing) => resolveListing(listing, categoryMap, cityMap))
    .sort((a, b) => a.legacyRecordId - b.legacyRecordId);
  const slugs = assignDeterministicSlugs(resolvedListings);
  const approvedIds = new Set(resolvedListings.map((listing) => listing.legacyRecordId));

  progress('Reading the historical sitemap');
  const sitemap = await readLegacySitemap({
    sitemapPath: options.sitemapPath,
    archivePath: options.archivePath,
    archiveEntry: options.archiveEntry,
  });
  const sourceSitemapIds = new Set(sitemap.ids);
  const sourceSitemapIdsMatched = sitemap.ids.filter((id) => sourceApprovedIds.has(id)).length;
  const sourceSitemapParity = sourceSitemapIds.size === sourceApprovedIds.size
    && [...sourceSitemapIds].every((id) => sourceApprovedIds.has(id));
  if (!sourceSitemapParity) {
    throw new Error('Approved source listings and the historical sitemap do not match exactly');
  }
  const selectedSitemapLegacyIds = sitemap.ids.filter((id) => approvedIds.has(id));
  const selectedSitemapIdsMatched = selectedSitemapLegacyIds.length;

  progress('Streaming and sanitizing approved listing images');
  const imagesByListing = new Map<number, LegacyImageAsset[]>();
  const rawImageListingIds = new Set<number>();
  const dedupe = new Set<string>();
  let imageRows = 0;
  let selectedImageRows = 0;
  let acceptedImages = 0;
  let rejectedImages = 0;
  let deduplicatedImages = 0;

  await streamMysqlDump({
    filePath: options.dumpPath,
    tables: ['IMAGES'],
    hashSource: false,
    onRow: async (row) => {
      imageRows += 1;
      const listingId = parseRequiredInteger(text(row, 'listing_id'), 'IMAGES.listing_id');
      if (!approvedIds.has(listingId)) return;
      selectedImageRows += 1;
      rawImageListingIds.add(listingId);
      const sequence = parseRequiredInteger(text(row, 'image_seq_number'), 'IMAGES.image_seq_number');
      const role = normalizeImageRole(text(row, 'image_type'));
      try {
        const asset = await sanitizeLegacyImage({
          input: bufferValue(columnValue(row, 'image')),
          legacyListingId: listingId,
          role,
          sequence,
          outputDirectory: options.imageDirectory,
        });
        const dedupeKey = `${listingId}:${asset.sha256}`;
        if (dedupe.has(dedupeKey)) {
          deduplicatedImages += 1;
          return;
        }
        dedupe.add(dedupeKey);
        const images = imagesByListing.get(listingId) || [];
        images.push(asset);
        imagesByListing.set(listingId, images);
        acceptedImages += 1;
      } catch {
        rejectedImages += 1;
      }
    },
  });

  const listings: LegacyListingManifestRecord[] = resolvedListings.map((listing) => ({
    ...listing,
    slugCandidate: slugs.get(listing.legacyRecordId)!,
    images: (imagesByListing.get(listing.legacyRecordId) || [])
      .sort((a, b) => a.sequence - b.sequence || a.sha256.localeCompare(b.sha256)),
  }));
  const expectedImageFiles = listings
    .flatMap((listing) => listing.images.map((image) => path.join(String(listing.legacyRecordId), `${image.sha256}.webp`)))
    .sort();
  const actualImageFiles = await listRelativeFiles(options.imageDirectory);
  if (
    expectedImageFiles.length !== actualImageFiles.length
    || expectedImageFiles.some((file, index) => file !== actualImageFiles[index])
  ) {
    throw new Error('Legacy image output contains missing or stale files');
  }
  const counts: LegacyExtractionCounts = {
    listingRows,
    sourceApprovedListings: rawApprovedListings.length,
    excludedListings: rawApprovedListings.length - listings.length,
    selectedListings: listings.length,
    uniqueSelectedLegacyIds: approvedIds.size,
    sourceSitemapIds: sitemap.ids.length,
    sourceSitemapIdsMatched,
    selectedSitemapIds: selectedSitemapLegacyIds.length,
    selectedSitemapIdsMatched,
    selectedPrimaryCategories: new Set(listings.map((listing) => listing.primaryCategory.legacyId)).size,
    imageRows,
    selectedImageRows,
    selectedListingsWithImageRows: rawImageListingIds.size,
    selectedListingsWithImages: listings.filter((listing) => listing.images.length > 0).length,
    acceptedImages,
    rejectedImages,
    deduplicatedImages,
  };
  const manifest: LegacyManifest = {
    schemaVersion: 2,
    batchId: options.batchId || DEFAULT_IMPORT_BATCH,
    source: {
      site: LEGACY_SOURCE,
      dumpSha256: firstPass.sourceSha256,
      sitemapSha256: sitemap.sha256,
    },
    selection: {
      status: 'approved',
      excludedCountryCodes: [...EXCLUDED_LEGACY_COUNTRY_CODES],
    },
    counts,
    sitemapLegacyIds: selectedSitemapLegacyIds,
    listings,
  };

  validateManifest(manifest, { strictExpectedCounts: options.strictExpectedCounts !== false });
  const manifestText = serializeDeterministically(manifest);
  const manifestSha256 = sha256Text(manifestText);
  const report = buildSafeReport(manifest, manifestSha256);
  assertSafeReport(report);

  await mkdir(path.dirname(options.manifestPath), { recursive: true });
  await mkdir(path.dirname(options.reportPath), { recursive: true });
  await writeFile(options.manifestPath, manifestText, { mode: 0o600 });
  await writeFile(options.reportPath, serializeDeterministically(report));
  return { manifest, manifestSha256 };
}

function parseArguments(argv: string[]): ExtractLegacyOptions {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--no-strict') {
      flags.add(argument);
      continue;
    }
    if (!argument.startsWith('--') || !argv[index + 1]) throw new Error(`Invalid argument ${argument}`);
    values.set(argument, argv[index + 1]);
    index += 1;
  }
  const dumpPath = values.get('--dump');
  const manifestPath = values.get('--output');
  const reportPath = values.get('--report');
  const imageDirectory = values.get('--images');
  const sitemapPath = values.get('--sitemap');
  const archivePath = values.get('--archive');
  if (!dumpPath || !manifestPath || !reportPath || !imageDirectory) {
    throw new Error('Required: --dump, --output, --report, and --images');
  }
  if (Boolean(sitemapPath) === Boolean(archivePath)) {
    throw new Error('Provide exactly one of --sitemap or --archive');
  }
  return {
    dumpPath,
    manifestPath,
    reportPath,
    imageDirectory,
    sitemapPath,
    archivePath,
    archiveEntry: values.get('--archive-entry'),
    batchId: values.get('--batch'),
    strictExpectedCounts: !flags.has('--no-strict'),
    progress: (message) => console.error(`[legacy] ${message}`),
  };
}

async function main(): Promise<void> {
  const options = parseArguments(process.argv.slice(2));
  const result = await extractLegacyData(options);
  console.log(JSON.stringify({
    manifestSha256: result.manifestSha256,
    counts: result.manifest.counts,
    output: options.manifestPath,
    report: options.reportPath,
  }, null, 2));
}

if (/[/\\]extract\.(?:ts|js)$/.test(process.argv[1] || '')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy extraction failed');
    process.exitCode = 1;
  });
}
