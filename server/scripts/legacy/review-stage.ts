import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  PrismaClient,
  type LegacyRoute,
  type Listing,
  type Prisma,
} from '@prisma/client';
import {
  validateReviewPacket,
  type LegacyReviewPacket,
  type ProposedListingContent,
  type ReviewDisposition,
} from './review.js';
import type { LegacyListingManifestRecord, LegacyManifest } from './types.js';
import { validateManifest } from './validate.js';

type ReviewStageMode = 'dry-run' | 'apply' | 'resume';
type ReviewStageAction = 'update' | 'unchanged' | 'protected';
type StageDatabase = PrismaClient | Prisma.TransactionClient;

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const REVIEW_METHOD_PREFIX = 'legacy-review:';

export interface ExpectedStageListing {
  title: string;
  titleEn: string;
  description: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  latitude: null;
  longitude: null;
  placeId: null;
  website: string | null;
  photos: string[];
  isActive: false;
  source: 'legacy';
  isClaimed: false;
  claimedAt: null;
  phoneVerified: false;
  verificationStatus: 'PENDING';
  verificationMethod: string;
  lastVerifiedAt: null;
  contentUpdatedAt: Date;
  userId: null;
  categoryId: string;
}

interface PlannedReviewListing {
  legacyRecordId: number;
  listingId: string;
  action: ReviewStageAction;
  expected: ExpectedStageListing;
  reason?: string;
}

export interface ReviewStageSafety {
  listingsTotal: number;
  listingsInactive: number;
  listingsUnclaimed: number;
  listingsPhoneUnverified: number;
  listingsOwnerless: number;
  listingsUnverified: number;
  listingsPendingReview: number;
  listingsUnsafe: number;
  nonReadyRecordsChanged: number;
  routesTotal: number;
  routesPending: number;
  routesUnsafe: number;
}

export interface ReviewStagePlan {
  batchId: string;
  manifestSha256: string;
  reviewSha256: string;
  reviewRecords: number;
  dispositions: Record<ReviewDisposition, number>;
  candidates: PlannedReviewListing[];
  safety: ReviewStageSafety;
  safeToApply: boolean;
}

export interface ReviewStageSummary {
  mode: ReviewStageMode;
  batchId: string;
  manifestSha256: string;
  reviewSha256: string;
  reviewRecords: number;
  dispositions: Record<ReviewDisposition, number>;
  databaseWritesEnabled: boolean;
  productionStateChanged: boolean;
  safeToApply: boolean;
  candidates: Record<ReviewStageAction | 'total', number>;
  safety: ReviewStageSafety;
}

export interface ReviewStageApplyResult {
  before: ReviewStageSummary;
  after: ReviewStageSummary;
  updatesApplied: number;
}

type BuildReviewStageOptions = {
  prisma: StageDatabase;
  manifest: LegacyManifest;
  manifestSha256: string;
  review: unknown;
  reviewSha256: string;
  expectedRecordCount: number;
  now?: Date;
  strictExpectedCounts?: boolean;
};

function normalizeComparable(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalizeComparable);
  return value;
}

function stageListingMatches(listing: Listing, expected: ExpectedStageListing): boolean {
  return (Object.keys(expected) as Array<keyof ExpectedStageListing>).every((field) => (
    JSON.stringify(normalizeComparable(listing[field]))
    === JSON.stringify(normalizeComparable(expected[field]))
  ));
}

function reviewStateIsSafe(listing: Listing, batchId: string, source: string): boolean {
  if (
    listing.importBatchId !== batchId
    || listing.legacySource !== source
    || listing.legacyRecordId == null
    || listing.source !== 'legacy'
    || listing.isActive
    || listing.isClaimed
    || listing.claimedAt
    || listing.phoneVerified
    || listing.userId
    || listing.lastVerifiedAt
  ) {
    return false;
  }
  if (listing.verificationStatus === 'UNVERIFIED') {
    return listing.verificationMethod == null;
  }
  return listing.verificationStatus === 'PENDING'
    && Boolean(listing.verificationMethod?.match(/^legacy-review:[a-f0-9]{64}$/));
}

function normalizeAlias(value: string | null): string | null {
  if (!value) return null;
  return value.trim().replace(/^\/+|\/+$/g, '').toLocaleLowerCase('en-US');
}

function photoStorageKey(photo: string): string {
  try {
    return new URL(photo, 'https://local.invalid').pathname.replace(/^\/+/, '');
  } catch {
    throw new Error('Imported review candidate contains an invalid photo URL');
  }
}

function approvedPhotoUrls(
  listing: Listing,
  source: LegacyListingManifestRecord,
  approvedHashes: string[],
): string[] {
  const photoByStorageKey = new Map(
    listing.photos.map((photo) => [photoStorageKey(photo), photo]),
  );
  return approvedHashes.map((hash) => {
    const asset = source.images.find(({ sha256 }) => sha256 === hash);
    if (!asset) throw new Error('Review approved an image outside its source record');
    const photo = photoByStorageKey.get(asset.storageKey);
    if (!photo) throw new Error('An approved review image is missing from the staged import');
    return photo;
  });
}

export function expectedStageListing(
  listing: Listing,
  source: LegacyListingManifestRecord,
  proposed: ProposedListingContent,
  categoryId: string,
  reviewSha256: string,
): ExpectedStageListing {
  return {
    title: proposed.title,
    titleEn: proposed.titleEn,
    description: proposed.description,
    phone: proposed.phone!,
    address: proposed.address,
    city: proposed.cityNameFa,
    country: source.country.nameFa,
    latitude: null,
    longitude: null,
    placeId: null,
    website: proposed.website,
    photos: approvedPhotoUrls(listing, source, proposed.approvedImageSha256),
    isActive: false,
    source: 'legacy',
    isClaimed: false,
    claimedAt: null,
    phoneVerified: false,
    verificationStatus: 'PENDING',
    verificationMethod: `${REVIEW_METHOD_PREFIX}${reviewSha256}`,
    lastVerifiedAt: null,
    contentUpdatedAt: new Date(proposed.contentVerifiedAt),
    userId: null,
    categoryId,
  };
}

export interface ExpectedReviewRoute {
  kind: 'listing' | 'alias' | 'country';
  legacyListingId: number | null;
  targetListingId: string | null;
  targetPath: string;
}

export function expectedReviewRoutes(
  manifest: LegacyManifest,
  listingByLegacyId: Map<number, Listing>,
): Map<string, ExpectedReviewRoute> {
  const routes = new Map<string, ExpectedReviewRoute>();
  for (const listing of manifest.listings) {
    const imported = listingByLegacyId.get(listing.legacyRecordId)!;
    if (!imported.slug) throw new Error('Imported review candidate is missing its canonical slug');
    routes.set(`${manifest.source.site}:listing:${listing.legacyRecordId}`, {
      kind: 'listing',
      legacyListingId: listing.legacyRecordId,
      targetListingId: imported.id,
      targetPath: `/listing/${imported.slug}`,
    });
    const alias = normalizeAlias(listing.legacyAlias);
    if (alias) {
      routes.set(`${manifest.source.site}:alias:${alias}`, {
        kind: 'alias',
        legacyListingId: null,
        targetListingId: imported.id,
        targetPath: `/listing/${imported.slug}`,
      });
    }
  }
  for (const country of new Map(
    manifest.listings.map(({ country }) => [country.code, country]),
  ).values()) {
    routes.set(`${manifest.source.site}:country:${country.code}`, {
      kind: 'country',
      legacyListingId: null,
      targetListingId: null,
      targetPath: `/browse/${country.slug}`,
    });
  }
  return routes;
}

function routeIsSafe(
  route: LegacyRoute,
  manifest: LegacyManifest,
  expected: ExpectedReviewRoute | undefined,
): boolean {
  return Boolean(
    expected
    && route.source === manifest.source.site
    && route.importBatchId === manifest.batchId
    && route.disposition === 'PENDING'
    && route.kind === expected.kind
    && route.legacyListingId === expected.legacyListingId
    && route.targetListingId === expected.targetListingId
    && route.targetPath === expected.targetPath
  );
}

function countActions(candidates: PlannedReviewListing[]): ReviewStageSummary['candidates'] {
  const counts: ReviewStageSummary['candidates'] = {
    total: candidates.length,
    update: 0,
    unchanged: 0,
    protected: 0,
  };
  candidates.forEach(({ action }) => { counts[action] += 1; });
  return counts;
}

export function summarizeReviewStagePlan(
  plan: ReviewStagePlan,
  mode: ReviewStageMode,
  databaseWritesEnabled: boolean,
  productionStateChanged = false,
): ReviewStageSummary {
  return {
    mode,
    batchId: plan.batchId,
    manifestSha256: plan.manifestSha256,
    reviewSha256: plan.reviewSha256,
    reviewRecords: plan.reviewRecords,
    dispositions: plan.dispositions,
    databaseWritesEnabled,
    productionStateChanged,
    safeToApply: plan.safeToApply,
    candidates: countActions(plan.candidates),
    safety: plan.safety,
  };
}

export async function buildReviewStagePlan(
  options: BuildReviewStageOptions,
): Promise<ReviewStagePlan> {
  const {
    prisma,
    manifest,
    manifestSha256,
    review,
    reviewSha256,
    expectedRecordCount,
    now,
    strictExpectedCounts = true,
  } = options;
  if (!SHA256_PATTERN.test(reviewSha256)) throw new Error('Review SHA-256 is invalid');
  const manifestValidation = validateManifest(manifest, { strictExpectedCounts });
  if (manifestValidation.manifestSha256 !== manifestSha256) {
    throw new Error('Review staging manifest hash mismatch');
  }
  const validation = validateReviewPacket(review, manifest, manifestSha256, {
    expectedRecordCount,
    now,
  });
  const packet = validation.packet;

  const [listings, routes] = await Promise.all([
    prisma.listing.findMany({
      where: { importBatchId: manifest.batchId },
      orderBy: { legacyRecordId: 'asc' },
    }),
    prisma.legacyRoute.findMany({
      where: { importBatchId: manifest.batchId },
      orderBy: { key: 'asc' },
    }),
  ]);
  if (listings.length !== manifest.listings.length) {
    throw new Error('Imported listing batch does not match the reviewed manifest');
  }
  const listingByLegacyId = new Map(
    listings.map((listing) => [listing.legacyRecordId!, listing]),
  );
  if (
    listingByLegacyId.size !== manifest.listings.length
    || manifest.listings.some(({ legacyRecordId }) => !listingByLegacyId.has(legacyRecordId))
  ) {
    throw new Error('Imported listing identities do not match the reviewed manifest');
  }

  const expectedRoutes = expectedReviewRoutes(manifest, listingByLegacyId);
  if (
    routes.length !== expectedRoutes.size
    || routes.some(({ key }) => !expectedRoutes.has(key))
  ) {
    throw new Error('Imported route batch does not match the reviewed manifest');
  }

  const readyRecords = packet.records.filter(({ disposition }) => disposition === 'READY_FOR_QA');
  const categorySlugs = [...new Set(readyRecords.map(({ proposed }) => proposed!.categorySlug))];
  const categories = await prisma.category.findMany({
    where: { slug: { in: categorySlugs } },
    select: { id: true, slug: true },
  });
  const categoryBySlug = new Map(categories.map(({ id, slug }) => [slug, id]));
  if (categorySlugs.some((slug) => !categoryBySlug.has(slug))) {
    throw new Error('A reviewed category is missing from the production taxonomy');
  }

  const sourceByLegacyId = new Map(
    manifest.listings.map((listing) => [listing.legacyRecordId, listing]),
  );
  const candidates = readyRecords.map((record): PlannedReviewListing => {
    const listing = listingByLegacyId.get(record.legacyRecordId)!;
    const source = sourceByLegacyId.get(record.legacyRecordId)!;
    const expected = expectedStageListing(
      listing,
      source,
      record.proposed!,
      categoryBySlug.get(record.proposed!.categorySlug)!,
      reviewSha256,
    );
    if (!reviewStateIsSafe(listing, manifest.batchId, manifest.source.site)) {
      return {
        legacyRecordId: record.legacyRecordId,
        listingId: listing.id,
        action: 'protected',
        expected,
        reason: 'listing has left the inactive managed-review state',
      };
    }
    if (listing.verificationStatus === 'UNVERIFIED') {
      return {
        legacyRecordId: record.legacyRecordId,
        listingId: listing.id,
        action: 'update',
        expected,
      };
    }
    if (listing.verificationMethod !== `${REVIEW_METHOD_PREFIX}${reviewSha256}`) {
      return {
        legacyRecordId: record.legacyRecordId,
        listingId: listing.id,
        action: 'protected',
        expected,
        reason: 'listing is bound to a different review packet',
      };
    }
    return {
      legacyRecordId: record.legacyRecordId,
      listingId: listing.id,
      action: stageListingMatches(listing, expected) ? 'unchanged' : 'protected',
      expected,
      ...(stageListingMatches(listing, expected)
        ? {}
        : { reason: 'reviewed listing content no longer matches its staged packet' }),
    };
  });

  const nonReadyRecordsChanged = packet.records
    .filter(({ disposition }) => disposition !== 'READY_FOR_QA')
    .filter(({ legacyRecordId }) => {
      const listing = listingByLegacyId.get(legacyRecordId)!;
      return listing.verificationStatus !== 'UNVERIFIED' || listing.verificationMethod != null;
    }).length;
  const safeListings = listings.filter((listing) => (
    reviewStateIsSafe(listing, manifest.batchId, manifest.source.site)
  ));
  const safeRoutes = routes.filter((route) => (
    routeIsSafe(route, manifest, expectedRoutes.get(route.key))
  ));
  const safety: ReviewStageSafety = {
    listingsTotal: listings.length,
    listingsInactive: listings.filter(({ isActive }) => !isActive).length,
    listingsUnclaimed: listings.filter(({ isClaimed }) => !isClaimed).length,
    listingsPhoneUnverified: listings.filter(({ phoneVerified }) => !phoneVerified).length,
    listingsOwnerless: listings.filter(({ userId }) => userId == null).length,
    listingsUnverified: listings.filter(({ verificationStatus }) => verificationStatus === 'UNVERIFIED').length,
    listingsPendingReview: listings.filter(({ verificationStatus }) => verificationStatus === 'PENDING').length,
    listingsUnsafe: listings.length - safeListings.length,
    nonReadyRecordsChanged,
    routesTotal: routes.length,
    routesPending: routes.filter(({ disposition }) => disposition === 'PENDING').length,
    routesUnsafe: routes.length - safeRoutes.length,
  };
  const safeToApply = candidates.every(({ action }) => action !== 'protected')
    && safety.listingsUnsafe === 0
    && safety.nonReadyRecordsChanged === 0
    && safety.routesUnsafe === 0;

  return {
    batchId: manifest.batchId,
    manifestSha256,
    reviewSha256,
    reviewRecords: packet.records.length,
    dispositions: validation.summary.dispositions,
    candidates,
    safety,
    safeToApply,
  };
}

function updateData(expected: ExpectedStageListing): Prisma.ListingUncheckedUpdateInput {
  return expected;
}

export async function applyReviewStage(
  options: BuildReviewStageOptions & { mode: 'apply' | 'resume' },
): Promise<ReviewStageApplyResult> {
  const { prisma, mode } = options;
  if (!(prisma instanceof PrismaClient)) {
    throw new Error('Review stage writes require a PrismaClient transaction owner');
  }
  const operationNow = options.now || new Date();
  return prisma.$transaction(async (tx) => {
    const beforePlan = await buildReviewStagePlan({ ...options, prisma: tx, now: operationNow });
    if (!beforePlan.safeToApply) {
      throw new Error('Review stage is blocked by protected or unsafe production state');
    }
    let updatesApplied = 0;
    for (const candidate of beforePlan.candidates) {
      if (candidate.action !== 'update') continue;
      const updated = await tx.listing.updateMany({
        where: {
          id: candidate.listingId,
          importBatchId: beforePlan.batchId,
          legacyRecordId: candidate.legacyRecordId,
          source: 'legacy',
          isActive: false,
          isClaimed: false,
          claimedAt: null,
          phoneVerified: false,
          userId: null,
          verificationStatus: 'UNVERIFIED',
          verificationMethod: null,
          lastVerifiedAt: null,
        },
        data: updateData(candidate.expected),
      });
      if (updated.count !== 1) throw new Error('Review stage became stale before update');
      updatesApplied += 1;
    }
    const afterPlan = await buildReviewStagePlan({ ...options, prisma: tx, now: operationNow });
    if (
      !afterPlan.safeToApply
      || afterPlan.candidates.some(({ action }) => action !== 'unchanged')
    ) {
      throw new Error('Review stage post-write invariants failed');
    }
    return {
      before: summarizeReviewStagePlan(beforePlan, mode, true, false),
      after: summarizeReviewStagePlan(afterPlan, mode, true, updatesApplied > 0),
      updatesApplied,
    };
  });
}

export async function reportReviewStage(prisma: PrismaClient, batchId: string): Promise<{
  batchId: string;
  listings: {
    total: number;
    active: number;
    claimed: number;
    phoneVerified: number;
    owned: number;
    unverified: number;
    pendingReview: number;
    verified: number;
    retired: number;
  };
  routes: { total: number; pending: number; redirect: number; gone: number };
}> {
  const [listings, routes] = await Promise.all([
    prisma.listing.findMany({
      where: { importBatchId: batchId },
      select: {
        isActive: true,
        isClaimed: true,
        phoneVerified: true,
        userId: true,
        verificationStatus: true,
        verificationMethod: true,
      },
    }),
    prisma.legacyRoute.findMany({
      where: { importBatchId: batchId },
      select: { disposition: true },
    }),
  ]);
  return {
    batchId,
    listings: {
      total: listings.length,
      active: listings.filter(({ isActive }) => isActive).length,
      claimed: listings.filter(({ isClaimed }) => isClaimed).length,
      phoneVerified: listings.filter(({ phoneVerified }) => phoneVerified).length,
      owned: listings.filter(({ userId }) => userId != null).length,
      unverified: listings.filter(({ verificationStatus }) => verificationStatus === 'UNVERIFIED').length,
      pendingReview: listings.filter(({ verificationStatus, verificationMethod }) => (
        verificationStatus === 'PENDING'
        && verificationMethod?.startsWith(REVIEW_METHOD_PREFIX)
      )).length,
      verified: listings.filter(({ verificationStatus }) => verificationStatus === 'VERIFIED').length,
      retired: listings.filter(({ verificationStatus }) => verificationStatus === 'RETIRED').length,
    },
    routes: {
      total: routes.length,
      pending: routes.filter(({ disposition }) => disposition === 'PENDING').length,
      redirect: routes.filter(({ disposition }) => disposition === 'REDIRECT').length,
      gone: routes.filter(({ disposition }) => disposition === 'GONE').length,
    },
  };
}

type CommandMode = ReviewStageMode | 'report';

interface ReviewStageArguments {
  mode: CommandMode;
  manifestPath?: string;
  reviewPath?: string;
  sourceBucket?: string;
  sourcePrefix?: string;
  batchId?: string;
  confirmedManifestSha256?: string;
  confirmedReviewSha256?: string;
  expectedRecordCount?: number;
}

const USAGE = [
  'Usage:',
  '  npm run legacy:review-stage -- --dry-run --manifest <manifest.json> --review <review.json> --batch <id> --expected-records <count>',
  '  npm run legacy:review-stage -- --apply|--resume --manifest <manifest.json> --review <review.json> --batch <id> --expected-records <count> --confirm-manifest-sha <sha256> --confirm-review-sha <sha256>',
  '  node scripts/legacy/review-stage.js --dry-run|--apply|--resume --source-bucket <private-bucket> --source-prefix <prefix> --batch <id> --expected-records <count> [write confirmations]',
  '  npm run legacy:review-stage -- --report --batch <id>',
].join('\n');

function parseArguments(argv: string[]): ReviewStageArguments {
  const modes: CommandMode[] = [];
  const values = new Map<string, string>();
  const modeFlags: Record<string, CommandMode> = {
    '--dry-run': 'dry-run',
    '--apply': 'apply',
    '--resume': 'resume',
    '--report': 'report',
  };
  const valueFlags = new Set([
    '--manifest',
    '--review',
    '--source-bucket',
    '--source-prefix',
    '--batch',
    '--confirm-manifest-sha',
    '--confirm-review-sha',
    '--expected-records',
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (modeFlags[argument]) {
      modes.push(modeFlags[argument]);
      continue;
    }
    if (!valueFlags.has(argument)) throw new Error(USAGE);
    const value = argv[index + 1];
    if (!value || value.startsWith('--') || values.has(argument)) throw new Error(USAGE);
    values.set(argument, value);
    index += 1;
  }
  if (modes.length !== 1) throw new Error(USAGE);
  const expectedRecordCountText = values.get('--expected-records');
  const expectedRecordCount = expectedRecordCountText === undefined
    ? undefined
    : Number(expectedRecordCountText);
  return {
    mode: modes[0],
    manifestPath: values.get('--manifest'),
    reviewPath: values.get('--review'),
    sourceBucket: values.get('--source-bucket'),
    sourcePrefix: values.get('--source-prefix'),
    batchId: values.get('--batch'),
    confirmedManifestSha256: values.get('--confirm-manifest-sha'),
    confirmedReviewSha256: values.get('--confirm-review-sha'),
    expectedRecordCount,
  };
}

function assertBatchId(batchId: string | undefined): asserts batchId is string {
  if (!batchId || !/^[a-z0-9][a-z0-9._-]{2,100}$/.test(batchId)) {
    throw new Error('A valid explicit --batch value is required');
  }
}

function assertWriteEnabled(): void {
  if (process.env.LEGACY_REVIEW_STAGE_WRITE_ENABLED !== 'I_UNDERSTAND') {
    throw new Error('Review stage writes require LEGACY_REVIEW_STAGE_WRITE_ENABLED=I_UNDERSTAND');
  }
  if (
    process.env.NODE_ENV === 'production'
    && process.env.LEGACY_REVIEW_STAGE_PRODUCTION_ENABLED !== 'I_UNDERSTAND_PRODUCTION'
  ) {
    throw new Error(
      'Production review staging requires LEGACY_REVIEW_STAGE_PRODUCTION_ENABLED=I_UNDERSTAND_PRODUCTION',
    );
  }
}

interface LoadedReviewSource {
  manifest: LegacyManifest;
  manifestSha256: string;
  review: LegacyReviewPacket;
  reviewSha256: string;
}

function parseSourceBytes(manifestBytes: Buffer, reviewBytes: Buffer): LoadedReviewSource {
  if (manifestBytes.length === 0 || manifestBytes.length > 5 * 1024 * 1024) {
    throw new Error('Private source manifest size is outside the accepted range');
  }
  if (reviewBytes.length === 0 || reviewBytes.length > 1 * 1024 * 1024) {
    throw new Error('Private review packet size is outside the accepted range');
  }
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as LegacyManifest;
  const validation = validateManifest(manifest);
  const manifestSha256 = createHash('sha256').update(manifestBytes).digest('hex');
  if (validation.manifestSha256 !== manifestSha256) {
    throw new Error('Manifest bytes are not in canonical validated form');
  }
  return {
    manifest,
    manifestSha256,
    review: JSON.parse(reviewBytes.toString('utf8')) as LegacyReviewPacket,
    reviewSha256: createHash('sha256').update(reviewBytes).digest('hex'),
  };
}

async function readS3Object(
  client: S3Client,
  bucket: string,
  key: string,
  maxBytes: number,
): Promise<Buffer> {
  const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!response.Body || (response.ContentLength ?? maxBytes + 1) > maxBytes) {
    throw new Error('Private review source object is missing or too large');
  }
  const bytes = Buffer.from(await response.Body.transformToByteArray());
  if (bytes.length === 0 || bytes.length > maxBytes) {
    throw new Error('Private review source object is empty or too large');
  }
  return bytes;
}

async function loadReviewSource(arguments_: ReviewStageArguments): Promise<LoadedReviewSource> {
  const usesS3 = Boolean(arguments_.sourceBucket || arguments_.sourcePrefix);
  if (!usesS3) {
    if (!arguments_.manifestPath || !arguments_.reviewPath) throw new Error(USAGE);
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Production review staging requires the private S3 source');
    }
    return parseSourceBytes(
      await readFile(arguments_.manifestPath),
      await readFile(arguments_.reviewPath),
    );
  }
  if (
    !arguments_.sourceBucket
    || !arguments_.sourcePrefix
    || arguments_.manifestPath
    || arguments_.reviewPath
  ) {
    throw new Error('Use local review files or private S3 source arguments, never both');
  }
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(arguments_.sourceBucket)) {
    throw new Error('Invalid private source bucket name');
  }
  const sourcePrefix = arguments_.sourcePrefix.replace(/^\/+|\/+$/g, '');
  if (!/^[a-z0-9][a-z0-9/_-]{0,200}$/.test(sourcePrefix)) {
    throw new Error('Invalid private source prefix');
  }
  if (arguments_.sourceBucket === process.env.S3_UPLOADS_BUCKET) {
    throw new Error('The private review source may not use the public uploads bucket');
  }
  const client = new S3Client({
    region: process.env.AWS_REGION || process.env.S3_UPLOADS_REGION || 'us-east-1',
  });
  const [manifestBytes, reviewBytes] = await Promise.all([
    readS3Object(client, arguments_.sourceBucket, `${sourcePrefix}/manifest.json`, 5 * 1024 * 1024),
    readS3Object(client, arguments_.sourceBucket, `${sourcePrefix}/review.json`, 1 * 1024 * 1024),
  ]);
  return parseSourceBytes(manifestBytes, reviewBytes);
}

async function main(): Promise<void> {
  const arguments_ = parseArguments(process.argv.slice(2));
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  assertBatchId(arguments_.batchId);
  const prisma = new PrismaClient();
  try {
    if (arguments_.mode === 'report') {
      console.log(JSON.stringify(await reportReviewStage(prisma, arguments_.batchId), null, 2));
      return;
    }
    if (
      !Number.isSafeInteger(arguments_.expectedRecordCount)
      || arguments_.expectedRecordCount! < 1
      || arguments_.expectedRecordCount! > 51
    ) {
      throw new Error('An explicit --expected-records value from 1 to 51 is required');
    }
    const source = await loadReviewSource(arguments_);
    if (source.manifest.batchId !== arguments_.batchId) {
      throw new Error('The explicit batch does not match the reviewed manifest');
    }
    const options: BuildReviewStageOptions = {
      prisma,
      ...source,
      expectedRecordCount: arguments_.expectedRecordCount!,
    };
    if (arguments_.mode === 'dry-run') {
      const plan = await buildReviewStagePlan(options);
      console.log(JSON.stringify(summarizeReviewStagePlan(plan, 'dry-run', false), null, 2));
      return;
    }
    if (
      arguments_.confirmedManifestSha256 !== source.manifestSha256
      || arguments_.confirmedReviewSha256 !== source.reviewSha256
    ) {
      throw new Error('Apply and resume require both exact SHA-256 confirmations');
    }
    assertWriteEnabled();
    console.log(JSON.stringify(await applyReviewStage({
      ...options,
      mode: arguments_.mode,
    }), null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (/[/\\]review-stage\.(?:ts|js)$/.test(process.argv[1] || '')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy review staging failed');
    process.exitCode = 1;
  });
}
