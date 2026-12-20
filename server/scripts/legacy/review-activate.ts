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
  isSeoEligibleListing,
  listingDuplicateKey,
  selectCanonicalListings,
} from '../../src/utils/seo.js';
import {
  validateReviewPacket,
  type LegacyReviewPacket,
  type ReviewDisposition,
} from './review.js';
import {
  expectedReviewRoutes,
  expectedStageListing,
  type ExpectedReviewRoute,
  type ExpectedStageListing,
} from './review-stage.js';
import type { LegacyManifest } from './types.js';
import { validateManifest } from './validate.js';

type ActivationMode = 'dry-run' | 'apply' | 'resume';
type ActivationAction = 'activate' | 'unchanged' | 'protected';
type RouteAction = 'redirect' | 'unchanged' | 'protected';
type ActivationDatabase = PrismaClient | Prisma.TransactionClient;

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const REVIEW_METHOD_PREFIX = 'legacy-review:';

type ExpectedActivatedListing = Omit<
  ExpectedStageListing,
  'isActive' | 'verificationStatus' | 'lastVerifiedAt'
> & {
  isActive: true;
  verificationStatus: 'VERIFIED';
  lastVerifiedAt: Date;
};

interface PlannedActivationListing {
  legacyRecordId: number;
  listingId: string;
  currentUpdatedAt: Date;
  action: ActivationAction;
  expectedStaged: ExpectedStageListing;
  expectedActivated: ExpectedActivatedListing;
  reason?: string;
}

interface PlannedActivationRoute {
  routeId: string;
  key: string;
  currentUpdatedAt: Date;
  action: RouteAction;
  expectedDisposition: 'PENDING' | 'REDIRECT';
  reason?: string;
}

export interface ReviewActivationSafety {
  listingsTotal: number;
  listingsActive: number;
  listingsInactive: number;
  listingsVerified: number;
  readyStaged: number;
  readyActivated: number;
  readySeoEligible: number;
  nonReadyUntouched: number;
  listingsUnsafe: number;
  duplicateConflicts: number;
  routesTotal: number;
  routesPending: number;
  routesRedirect: number;
  readyRoutes: number;
  routesUnsafe: number;
}

export interface ReviewActivationPlan {
  batchId: string;
  manifestSha256: string;
  reviewSha256: string;
  reviewRecords: number;
  dispositions: Record<ReviewDisposition, number>;
  candidates: PlannedActivationListing[];
  routes: PlannedActivationRoute[];
  safety: ReviewActivationSafety;
  safeToApply: boolean;
}

export interface ReviewActivationSummary {
  mode: ActivationMode;
  batchId: string;
  manifestSha256: string;
  reviewSha256: string;
  reviewRecords: number;
  dispositions: Record<ReviewDisposition, number>;
  databaseWritesEnabled: boolean;
  productionStateChanged: boolean;
  safeToApply: boolean;
  candidates: Record<ActivationAction | 'total', number>;
  routes: Record<RouteAction | 'total', number>;
  safety: ReviewActivationSafety;
}

export interface ReviewActivationApplyResult {
  before: ReviewActivationSummary;
  after: ReviewActivationSummary;
  listingsActivated: number;
  routesRedirected: number;
}

type BuildReviewActivationOptions = {
  prisma: ActivationDatabase;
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

function listingMatchesExpected(
  listing: Listing,
  expected: ExpectedStageListing | ExpectedActivatedListing,
): boolean {
  return Object.entries(expected).every(([field, value]) => (
    JSON.stringify(normalizeComparable(listing[field as keyof Listing]))
    === JSON.stringify(normalizeComparable(value))
  ));
}

function nonReadyListingIsUntouched(
  listing: Listing,
  batchId: string,
  source: string,
): boolean {
  return Boolean(
    listing.importBatchId === batchId
    && listing.legacySource === source
    && listing.legacyRecordId != null
    && listing.source === 'legacy'
    && !listing.isActive
    && !listing.isClaimed
    && !listing.claimedAt
    && !listing.phoneVerified
    && !listing.userId
    && listing.verificationStatus === 'UNVERIFIED'
    && listing.verificationMethod == null
    && listing.lastVerifiedAt == null
  );
}

function routeStructureMatches(
  route: LegacyRoute,
  manifest: LegacyManifest,
  expected: ExpectedReviewRoute | undefined,
): boolean {
  return Boolean(
    expected
    && route.source === manifest.source.site
    && route.importBatchId === manifest.batchId
    && route.kind === expected.kind
    && route.legacyListingId === expected.legacyListingId
    && route.targetListingId === expected.targetListingId
    && route.targetPath === expected.targetPath
  );
}

function countCandidateActions(
  candidates: PlannedActivationListing[],
): ReviewActivationSummary['candidates'] {
  const counts: ReviewActivationSummary['candidates'] = {
    total: candidates.length,
    activate: 0,
    unchanged: 0,
    protected: 0,
  };
  candidates.forEach(({ action }) => { counts[action] += 1; });
  return counts;
}

function countRouteActions(routes: PlannedActivationRoute[]): ReviewActivationSummary['routes'] {
  const counts: ReviewActivationSummary['routes'] = {
    total: routes.length,
    redirect: 0,
    unchanged: 0,
    protected: 0,
  };
  routes.forEach(({ action }) => { counts[action] += 1; });
  return counts;
}

export function summarizeReviewActivationPlan(
  plan: ReviewActivationPlan,
  mode: ActivationMode,
  databaseWritesEnabled: boolean,
  productionStateChanged = false,
): ReviewActivationSummary {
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
    candidates: countCandidateActions(plan.candidates),
    routes: countRouteActions(plan.routes),
    safety: plan.safety,
  };
}

export async function buildReviewActivationPlan(
  options: BuildReviewActivationOptions,
): Promise<ReviewActivationPlan> {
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
    throw new Error('Review activation manifest hash mismatch');
  }
  const validation = validateReviewPacket(review, manifest, manifestSha256, {
    expectedRecordCount,
    now,
  });
  const packet = validation.packet;

  const [listings, routes, activeListings] = await Promise.all([
    prisma.listing.findMany({
      where: { importBatchId: manifest.batchId },
      orderBy: { legacyRecordId: 'asc' },
    }),
    prisma.legacyRoute.findMany({
      where: { importBatchId: manifest.batchId },
      orderBy: { key: 'asc' },
    }),
    prisma.listing.findMany({
      where: { isActive: true },
      orderBy: { id: 'asc' },
    }),
  ]);
  if (listings.length !== manifest.listings.length) {
    throw new Error('Imported listing batch does not match the activation manifest');
  }
  const listingByLegacyId = new Map(
    listings.map((listing) => [listing.legacyRecordId!, listing]),
  );
  if (
    listingByLegacyId.size !== manifest.listings.length
    || manifest.listings.some(({ legacyRecordId }) => !listingByLegacyId.has(legacyRecordId))
  ) {
    throw new Error('Imported listing identities do not match the activation manifest');
  }

  const expectedRoutes = expectedReviewRoutes(manifest, listingByLegacyId);
  if (
    routes.length !== expectedRoutes.size
    || routes.some(({ key }) => !expectedRoutes.has(key))
  ) {
    throw new Error('Imported route batch does not match the activation manifest');
  }

  const readyRecords = packet.records.filter(({ disposition }) => disposition === 'READY_FOR_QA');
  if (readyRecords.length === 0) throw new Error('Review packet contains no READY_FOR_QA records');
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
  const readyListingIds = new Set(
    readyRecords.map(({ legacyRecordId }) => listingByLegacyId.get(legacyRecordId)!.id),
  );
  const baseCandidates = readyRecords.map((record) => {
    const listing = listingByLegacyId.get(record.legacyRecordId)!;
    const source = sourceByLegacyId.get(record.legacyRecordId)!;
    const expectedStaged = expectedStageListing(
      listing,
      source,
      record.proposed!,
      categoryBySlug.get(record.proposed!.categorySlug)!,
      reviewSha256,
    );
    const expectedActivated: ExpectedActivatedListing = {
      ...expectedStaged,
      isActive: true,
      verificationStatus: 'VERIFIED',
      lastVerifiedAt: new Date(record.proposed!.contentVerifiedAt),
    };
    const simulated = { ...listing, ...expectedActivated } as Listing;
    let action: ActivationAction;
    let reason: string | undefined;
    if (listingMatchesExpected(listing, expectedStaged)) {
      action = 'activate';
    } else if (listingMatchesExpected(listing, expectedActivated)) {
      action = 'unchanged';
    } else {
      action = 'protected';
      reason = 'listing no longer matches its exact staged or activated review state';
    }
    return {
      legacyRecordId: record.legacyRecordId,
      listingId: listing.id,
      currentUpdatedAt: listing.updatedAt,
      action,
      expectedStaged,
      expectedActivated,
      simulated,
      reason,
    };
  });

  const simulatedCandidates = baseCandidates.map(({ simulated }) => simulated);
  const activeNonCandidates = activeListings.filter(({ id }) => !readyListingIds.has(id));
  const duplicateKeys = new Map<string, number>();
  simulatedCandidates.forEach((listing) => {
    const key = listingDuplicateKey(listing);
    duplicateKeys.set(key, (duplicateKeys.get(key) || 0) + 1);
  });
  const activeDuplicateKeys = new Set(activeNonCandidates.map(listingDuplicateKey));
  const canonicalIds = new Set(
    selectCanonicalListings([...activeNonCandidates, ...simulatedCandidates]).map(({ id }) => id),
  );
  let duplicateConflicts = 0;
  const candidates = baseCandidates.map(({ simulated, ...candidate }): PlannedActivationListing => {
    if (candidate.action === 'protected') return candidate;
    const duplicateKey = listingDuplicateKey(simulated);
    if ((duplicateKeys.get(duplicateKey) || 0) > 1 || activeDuplicateKeys.has(duplicateKey)) {
      duplicateConflicts += 1;
      return {
        ...candidate,
        action: 'protected',
        reason: 'an active or reviewed listing has the same canonical business identity',
      };
    }
    if (!isSeoEligibleListing(simulated) || !canonicalIds.has(simulated.id)) {
      return {
        ...candidate,
        action: 'protected',
        reason: 'activated listing would fail the standalone SEO eligibility policy',
      };
    }
    return candidate;
  });

  const plannedRoutes = routes.map((route): PlannedActivationRoute => {
    const expected = expectedRoutes.get(route.key);
    const isReadyRoute = Boolean(
      expected?.targetListingId
      && readyListingIds.has(expected.targetListingId)
      && (expected.kind === 'listing' || expected.kind === 'alias'),
    );
    const expectedDisposition = isReadyRoute ? 'REDIRECT' : 'PENDING';
    if (!routeStructureMatches(route, manifest, expected)) {
      return {
        routeId: route.id,
        key: route.key,
        currentUpdatedAt: route.updatedAt,
        action: 'protected',
        expectedDisposition,
        reason: 'legacy route no longer matches the reviewed manifest structure',
      };
    }
    if (route.disposition === expectedDisposition) {
      return {
        routeId: route.id,
        key: route.key,
        currentUpdatedAt: route.updatedAt,
        action: 'unchanged',
        expectedDisposition,
      };
    }
    if (isReadyRoute && route.disposition === 'PENDING') {
      return {
        routeId: route.id,
        key: route.key,
        currentUpdatedAt: route.updatedAt,
        action: 'redirect',
        expectedDisposition,
      };
    }
    return {
      routeId: route.id,
      key: route.key,
      currentUpdatedAt: route.updatedAt,
      action: 'protected',
      expectedDisposition,
      reason: 'legacy route has left its exact pending or activated state',
    };
  });

  const nonReadyListings = listings.filter(({ id }) => !readyListingIds.has(id));
  const nonReadyUntouched = nonReadyListings.filter((listing) => (
    nonReadyListingIsUntouched(listing, manifest.batchId, manifest.source.site)
  )).length;
  const readyStaged = candidates.filter(({ action }) => action === 'activate').length;
  const readyActivated = candidates.filter(({ action }) => action === 'unchanged').length;
  const readySeoEligible = simulatedCandidates.filter(isSeoEligibleListing).length;
  const listingCandidateUnsafe = candidates.filter(({ action }) => action === 'protected').length;
  const routeUnsafe = plannedRoutes.filter(({ action }) => action === 'protected').length;
  const safety: ReviewActivationSafety = {
    listingsTotal: listings.length,
    listingsActive: listings.filter(({ isActive }) => isActive).length,
    listingsInactive: listings.filter(({ isActive }) => !isActive).length,
    listingsVerified: listings.filter(({ verificationStatus }) => verificationStatus === 'VERIFIED').length,
    readyStaged,
    readyActivated,
    readySeoEligible,
    nonReadyUntouched,
    listingsUnsafe: listingCandidateUnsafe + (nonReadyListings.length - nonReadyUntouched),
    duplicateConflicts,
    routesTotal: routes.length,
    routesPending: routes.filter(({ disposition }) => disposition === 'PENDING').length,
    routesRedirect: routes.filter(({ disposition }) => disposition === 'REDIRECT').length,
    readyRoutes: plannedRoutes.filter(({ expectedDisposition }) => expectedDisposition === 'REDIRECT').length,
    routesUnsafe: routeUnsafe,
  };
  const safeToApply = safety.listingsUnsafe === 0
    && safety.duplicateConflicts === 0
    && safety.readySeoEligible === readyRecords.length
    && safety.nonReadyUntouched === nonReadyListings.length
    && safety.routesUnsafe === 0
    && safety.readyRoutes >= readyRecords.length;

  return {
    batchId: manifest.batchId,
    manifestSha256,
    reviewSha256,
    reviewRecords: packet.records.length,
    dispositions: validation.summary.dispositions,
    candidates,
    routes: plannedRoutes,
    safety,
    safeToApply,
  };
}

export async function applyReviewActivation(
  options: BuildReviewActivationOptions & { mode: 'apply' | 'resume' },
): Promise<ReviewActivationApplyResult> {
  const { prisma, mode } = options;
  if (!(prisma instanceof PrismaClient)) {
    throw new Error('Review activation writes require a PrismaClient transaction owner');
  }
  const operationNow = options.now || new Date();
  return prisma.$transaction(async (tx) => {
    const beforePlan = await buildReviewActivationPlan({
      ...options,
      prisma: tx,
      now: operationNow,
    });
    if (!beforePlan.safeToApply) {
      throw new Error('Review activation is blocked by protected or unsafe production state');
    }

    let listingsActivated = 0;
    for (const candidate of beforePlan.candidates) {
      if (candidate.action !== 'activate') continue;
      const updated = await tx.listing.updateMany({
        where: {
          id: candidate.listingId,
          updatedAt: candidate.currentUpdatedAt,
          importBatchId: beforePlan.batchId,
          legacyRecordId: candidate.legacyRecordId,
          source: 'legacy',
          isActive: false,
          isClaimed: false,
          claimedAt: null,
          phoneVerified: false,
          userId: null,
          verificationStatus: 'PENDING',
          verificationMethod: `${REVIEW_METHOD_PREFIX}${beforePlan.reviewSha256}`,
          lastVerifiedAt: null,
        },
        data: {
          isActive: true,
          verificationStatus: 'VERIFIED',
          lastVerifiedAt: candidate.expectedActivated.lastVerifiedAt,
        },
      });
      if (updated.count !== 1) throw new Error('Review activation became stale before listing update');
      listingsActivated += 1;
    }

    let routesRedirected = 0;
    for (const route of beforePlan.routes) {
      if (route.action !== 'redirect') continue;
      const updated = await tx.legacyRoute.updateMany({
        where: {
          id: route.routeId,
          key: route.key,
          updatedAt: route.currentUpdatedAt,
          importBatchId: beforePlan.batchId,
          disposition: 'PENDING',
        },
        data: { disposition: 'REDIRECT' },
      });
      if (updated.count !== 1) throw new Error('Review activation became stale before route update');
      routesRedirected += 1;
    }

    const afterPlan = await buildReviewActivationPlan({
      ...options,
      prisma: tx,
      now: operationNow,
    });
    if (
      !afterPlan.safeToApply
      || afterPlan.candidates.some(({ action }) => action !== 'unchanged')
      || afterPlan.routes.some(({ action }) => action !== 'unchanged')
    ) {
      throw new Error('Review activation post-write invariants failed');
    }
    return {
      before: summarizeReviewActivationPlan(beforePlan, mode, true, false),
      after: summarizeReviewActivationPlan(
        afterPlan,
        mode,
        true,
        listingsActivated > 0 || routesRedirected > 0,
      ),
      listingsActivated,
      routesRedirected,
    };
  });
}

export async function reportReviewActivation(prisma: PrismaClient, batchId: string): Promise<{
  batchId: string;
  listings: {
    total: number;
    active: number;
    inactive: number;
    claimed: number;
    phoneVerified: number;
    owned: number;
    unverified: number;
    pendingReview: number;
    verified: number;
    retired: number;
    sitemapEligible: number;
  };
  routes: { total: number; pending: number; redirect: number; gone: number };
}> {
  const [listings, activeListings, routes] = await Promise.all([
    prisma.listing.findMany({ where: { importBatchId: batchId } }),
    prisma.listing.findMany({ where: { isActive: true } }),
    prisma.legacyRoute.findMany({
      where: { importBatchId: batchId },
      select: { disposition: true },
    }),
  ]);
  const canonicalIds = new Set(selectCanonicalListings(activeListings).map(({ id }) => id));
  return {
    batchId,
    listings: {
      total: listings.length,
      active: listings.filter(({ isActive }) => isActive).length,
      inactive: listings.filter(({ isActive }) => !isActive).length,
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
      sitemapEligible: listings.filter(({ id }) => canonicalIds.has(id)).length,
    },
    routes: {
      total: routes.length,
      pending: routes.filter(({ disposition }) => disposition === 'PENDING').length,
      redirect: routes.filter(({ disposition }) => disposition === 'REDIRECT').length,
      gone: routes.filter(({ disposition }) => disposition === 'GONE').length,
    },
  };
}

type CommandMode = ActivationMode | 'report';

interface ReviewActivationArguments {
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
  '  npm run legacy:review-activate -- --dry-run --manifest <manifest.json> --review <review.json> --batch <id> --expected-records <count>',
  '  npm run legacy:review-activate -- --apply|--resume --manifest <manifest.json> --review <review.json> --batch <id> --expected-records <count> --confirm-manifest-sha <sha256> --confirm-review-sha <sha256>',
  '  node scripts/legacy/review-activate.js --dry-run|--apply|--resume --source-bucket <private-bucket> --source-prefix <prefix> --batch <id> --expected-records <count> [write confirmations]',
  '  npm run legacy:review-activate -- --report --batch <id>',
].join('\n');

function parseArguments(argv: string[]): ReviewActivationArguments {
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
  if (process.env.LEGACY_REVIEW_ACTIVATE_WRITE_ENABLED !== 'I_UNDERSTAND') {
    throw new Error(
      'Review activation writes require LEGACY_REVIEW_ACTIVATE_WRITE_ENABLED=I_UNDERSTAND',
    );
  }
  if (
    process.env.NODE_ENV === 'production'
    && process.env.LEGACY_REVIEW_ACTIVATE_PRODUCTION_ENABLED !== 'I_UNDERSTAND_PRODUCTION'
  ) {
    throw new Error(
      'Production review activation requires LEGACY_REVIEW_ACTIVATE_PRODUCTION_ENABLED=I_UNDERSTAND_PRODUCTION',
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

async function loadReviewSource(
  arguments_: ReviewActivationArguments,
): Promise<LoadedReviewSource> {
  const usesS3 = Boolean(arguments_.sourceBucket || arguments_.sourcePrefix);
  if (!usesS3) {
    if (!arguments_.manifestPath || !arguments_.reviewPath) throw new Error(USAGE);
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Production review activation requires the private S3 source');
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
      console.log(JSON.stringify(await reportReviewActivation(prisma, arguments_.batchId), null, 2));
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
    const options: BuildReviewActivationOptions = {
      prisma,
      ...source,
      expectedRecordCount: arguments_.expectedRecordCount!,
    };
    if (arguments_.mode === 'dry-run') {
      const plan = await buildReviewActivationPlan(options);
      console.log(JSON.stringify(summarizeReviewActivationPlan(plan, 'dry-run', false), null, 2));
      return;
    }
    if (
      arguments_.confirmedManifestSha256 !== source.manifestSha256
      || arguments_.confirmedReviewSha256 !== source.reviewSha256
    ) {
      throw new Error('Apply and resume require both exact SHA-256 confirmations');
    }
    assertWriteEnabled();
    console.log(JSON.stringify(await applyReviewActivation({
      ...options,
      mode: arguments_.mode,
    }), null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (/[/\\]review-activate\.(?:ts|js)$/.test(process.argv[1] || '')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy review activation failed');
    process.exitCode = 1;
  });
}
