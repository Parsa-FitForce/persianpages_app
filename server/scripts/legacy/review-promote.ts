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
import { reportReviewActivation } from './review-activate.js';
import type { LegacyManifest } from './types.js';
import { validateManifest } from './validate.js';

type PromotionMode = 'dry-run' | 'apply' | 'resume';
type PromotionDatabase = PrismaClient | Prisma.TransactionClient;
type ListingAction = 'promote' | 'retire-duplicate' | 'unchanged' | 'protected';
type RouteAction = 'retarget' | 'unchanged' | 'protected';

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const REVIEW_METHOD_PREFIX = 'legacy-review:';

type ExpectedPromotedListing = Omit<
  ExpectedStageListing,
  'isActive' | 'verificationStatus' | 'lastVerifiedAt'
> & {
  isActive: true;
  verificationStatus: 'VERIFIED';
  lastVerifiedAt: Date;
};

interface PlannedPromotionListing {
  listingId: string;
  legacyRecordId: number;
  currentUpdatedAt: Date;
  currentIsActive: boolean;
  currentVerificationStatus: Listing['verificationStatus'];
  currentVerificationMethod: string | null;
  currentLastVerifiedAt: Date | null;
  action: ListingAction;
  disposition?: ReviewDisposition;
  expectedPromoted?: ExpectedPromotedListing;
  duplicateTargetListingId?: string;
  reason?: string;
}

interface PlannedPromotionRoute {
  routeId: string;
  key: string;
  currentUpdatedAt: Date;
  currentTargetListingId: string | null;
  currentTargetPath: string | null;
  currentDisposition: LegacyRoute['disposition'];
  expectedTargetListingId: string | null;
  expectedTargetPath: string | null;
  expectedDisposition: 'PENDING' | 'REDIRECT' | 'GONE';
  action: RouteAction;
  reason?: string;
}

export interface ReviewPromotionSafety {
  listingsTotal: number;
  listingsActiveBefore: number;
  listingsActiveAfter: number;
  listingsVerifiedAfter: number;
  listingsRetiredAfter: number;
  readyRecords: number;
  duplicateRecords: number;
  readySeoEligible: number;
  readyCanonical: number;
  duplicateTargetsActive: number;
  nonReviewedAccepted: number;
  listingsProtected: number;
  duplicateConflicts: number;
  unexpectedNewSeoEligible: number;
  routesTotal: number;
  routesPendingAfter: number;
  routesRedirectAfter: number;
  routesGoneAfter: number;
  routesProtected: number;
}

export interface ReviewPromotionPlan {
  batchId: string;
  manifestSha256: string;
  reviewSha256: string;
  reviewRecords: number;
  dispositions: Record<ReviewDisposition, number>;
  listings: PlannedPromotionListing[];
  routes: PlannedPromotionRoute[];
  safety: ReviewPromotionSafety;
  safeToApply: boolean;
}

export interface ReviewPromotionSummary {
  mode: PromotionMode;
  batchId: string;
  manifestSha256: string;
  reviewSha256: string;
  reviewRecords: number;
  dispositions: Record<ReviewDisposition, number>;
  databaseWritesEnabled: boolean;
  productionStateChanged: boolean;
  safeToApply: boolean;
  listings: Record<ListingAction | 'total', number>;
  routes: Record<RouteAction | 'total', number>;
  safety: ReviewPromotionSafety;
}

export interface ReviewPromotionApplyResult {
  before: ReviewPromotionSummary;
  after: ReviewPromotionSummary;
  listingsPromoted: number;
  duplicatesRetired: number;
  routesRetargeted: number;
}

export type BuildReviewPromotionOptions = {
  prisma: PromotionDatabase;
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
  expected: ExpectedPromotedListing,
): boolean {
  return Object.entries(expected).every(([field, value]) => (
    JSON.stringify(normalizeComparable(listing[field as keyof Listing]))
    === JSON.stringify(normalizeComparable(value))
  ));
}

function managedIdentityMatches(
  listing: Listing,
  manifest: LegacyManifest,
  legacyRecordId: number,
): boolean {
  return Boolean(
    listing.importBatchId === manifest.batchId
    && listing.legacySource === manifest.source.site
    && listing.legacyRecordId === legacyRecordId
    && listing.source === 'legacy'
    && !listing.isClaimed
    && !listing.claimedAt
    && !listing.phoneVerified
    && !listing.userId
  );
}

function isUnverifiedPreviewState(listing: Pick<
  Listing,
  'verificationStatus' | 'verificationMethod' | 'lastVerifiedAt'
>): boolean {
  return listing.verificationStatus === 'UNVERIFIED'
    && listing.verificationMethod == null
    && listing.lastVerifiedAt == null;
}

export function isAcceptedNonReviewedPromotionState(
  listing: Pick<
    Listing,
    'isActive' | 'verificationStatus' | 'verificationMethod' | 'lastVerifiedAt'
  >,
): boolean {
  if (isUnverifiedPreviewState(listing)) return true;
  if (
    listing.isActive
    && listing.verificationStatus === 'VERIFIED'
    && listing.lastVerifiedAt != null
  ) {
    return Boolean(listing.verificationMethod?.match(/^legacy-review:[a-f0-9]{64}$/));
  }
  if (
    !listing.isActive
    && listing.verificationStatus === 'RETIRED'
    && listing.lastVerifiedAt == null
  ) {
    return Boolean(
      listing.verificationMethod?.match(/^legacy-review:[a-f0-9]{64}$/)
      || isManagedLegacyRetirementState(listing)
    );
  }
  return false;
}

export function isManagedLegacyRetirementState(
  listing: Pick<
    Listing,
    'isActive' | 'verificationStatus' | 'verificationMethod' | 'lastVerifiedAt'
  >,
): boolean {
  return Boolean(
    !listing.isActive
    && listing.verificationStatus === 'RETIRED'
    && listing.lastVerifiedAt == null
    && listing.verificationMethod?.match(
      /^legacy-retirement:[a-z0-9][a-z0-9._-]{2,100}$/,
    )
  );
}

function isExpectedRetiredState(listing: Listing, reviewSha256: string): boolean {
  return !listing.isActive
    && listing.verificationStatus === 'RETIRED'
    && listing.verificationMethod === `${REVIEW_METHOD_PREFIX}${reviewSha256}`
    && listing.lastVerifiedAt == null;
}

function normalizeIdentityPart(value: string | null | undefined): string {
  return (value || '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function safeDuplicateKey(listing: Listing): string | null {
  if (listing.placeId?.trim()) return listingDuplicateKey(listing);
  if (
    !normalizeIdentityPart(listing.address)
    || !normalizeIdentityPart(listing.city)
    || !normalizeIdentityPart(listing.country)
  ) {
    return null;
  }
  return listingDuplicateKey(listing);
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

function routeMatchesDesired(
  route: LegacyRoute,
  manifest: LegacyManifest,
  expected: ExpectedReviewRoute | undefined,
  targetListingId: string | null,
  targetPath: string | null,
  disposition: 'PENDING' | 'REDIRECT' | 'GONE',
): boolean {
  return Boolean(
    expected
    && route.source === manifest.source.site
    && route.importBatchId === manifest.batchId
    && route.kind === expected.kind
    && route.legacyListingId === expected.legacyListingId
    && route.targetListingId === targetListingId
    && route.targetPath === targetPath
    && route.disposition === disposition
  );
}

function countListingActions(
  listings: PlannedPromotionListing[],
): ReviewPromotionSummary['listings'] {
  const counts: ReviewPromotionSummary['listings'] = {
    total: listings.length,
    promote: 0,
    'retire-duplicate': 0,
    unchanged: 0,
    protected: 0,
  };
  listings.forEach(({ action }) => { counts[action] += 1; });
  return counts;
}

function countRouteActions(routes: PlannedPromotionRoute[]): ReviewPromotionSummary['routes'] {
  const counts: ReviewPromotionSummary['routes'] = {
    total: routes.length,
    retarget: 0,
    unchanged: 0,
    protected: 0,
  };
  routes.forEach(({ action }) => { counts[action] += 1; });
  return counts;
}

export function summarizeReviewPromotionPlan(
  plan: ReviewPromotionPlan,
  mode: PromotionMode,
  databaseWritesEnabled: boolean,
  productionStateChanged = false,
): ReviewPromotionSummary {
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
    listings: countListingActions(plan.listings),
    routes: countRouteActions(plan.routes),
    safety: plan.safety,
  };
}

export async function buildReviewPromotionPlan(
  options: BuildReviewPromotionOptions,
): Promise<ReviewPromotionPlan> {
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
  if (!SHA256_PATTERN.test(manifestSha256) || !SHA256_PATTERN.test(reviewSha256)) {
    throw new Error('Review promotion SHA-256 is invalid');
  }
  const manifestValidation = validateManifest(manifest, { strictExpectedCounts });
  if (manifestValidation.manifestSha256 !== manifestSha256) {
    throw new Error('Review promotion manifest hash mismatch');
  }
  const validation = validateReviewPacket(review, manifest, manifestSha256, {
    expectedRecordCount,
    now,
  });
  const packet = validation.packet;
  if (packet.records.some(({ disposition }) => disposition === 'RETIRE')) {
    throw new Error('Review promotion does not infer closure; RETIRE records require a separate workflow');
  }

  const [batchListings, routes, externalActiveListings] = await Promise.all([
    prisma.listing.findMany({
      where: { importBatchId: manifest.batchId },
      orderBy: { legacyRecordId: 'asc' },
    }),
    prisma.legacyRoute.findMany({
      where: { importBatchId: manifest.batchId },
      orderBy: { key: 'asc' },
    }),
    prisma.listing.findMany({
      where: {
        isActive: true,
        OR: [
          { importBatchId: null },
          { importBatchId: { not: manifest.batchId } },
        ],
      },
      orderBy: { id: 'asc' },
    }),
  ]);
  if (batchListings.length !== manifest.listings.length) {
    throw new Error('Imported listing batch does not match the promotion manifest');
  }
  const listingByLegacyId = new Map(
    batchListings.map((listing) => [listing.legacyRecordId!, listing]),
  );
  if (
    listingByLegacyId.size !== manifest.listings.length
    || manifest.listings.some(({ legacyRecordId }) => !listingByLegacyId.has(legacyRecordId))
  ) {
    throw new Error('Imported listing identities do not match the promotion manifest');
  }
  const expectedRoutes = expectedReviewRoutes(manifest, listingByLegacyId);
  if (
    routes.length !== expectedRoutes.size
    || routes.some(({ key }) => !expectedRoutes.has(key))
  ) {
    throw new Error('Imported route batch does not match the promotion manifest');
  }

  const reviewedByLegacyId = new Map(
    packet.records.map((record) => [record.legacyRecordId, record]),
  );
  const readyRecords = packet.records.filter(({ disposition }) => disposition === 'READY_FOR_QA');
  const duplicateRecords = packet.records.filter(({ disposition }) => disposition === 'DUPLICATE');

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
  const expectedPromotedByLegacyId = new Map<number, ExpectedPromotedListing>();
  readyRecords.forEach((record) => {
    const listing = listingByLegacyId.get(record.legacyRecordId)!;
    const source = sourceByLegacyId.get(record.legacyRecordId)!;
    const staged = expectedStageListing(
      listing,
      source,
      record.proposed!,
      categoryBySlug.get(record.proposed!.categorySlug)!,
      reviewSha256,
    );
    expectedPromotedByLegacyId.set(record.legacyRecordId, {
      ...staged,
      isActive: true,
      verificationStatus: 'VERIFIED',
      lastVerifiedAt: new Date(record.proposed!.contentVerifiedAt),
    });
  });

  let plannedListings: PlannedPromotionListing[] = batchListings.map((listing) => {
    const legacyRecordId = listing.legacyRecordId!;
    const record = reviewedByLegacyId.get(legacyRecordId);
    const base = {
      listingId: listing.id,
      legacyRecordId,
      currentUpdatedAt: listing.updatedAt,
      currentIsActive: listing.isActive,
      currentVerificationStatus: listing.verificationStatus,
      currentVerificationMethod: listing.verificationMethod,
      currentLastVerifiedAt: listing.lastVerifiedAt,
      ...(record ? { disposition: record.disposition } : {}),
    };
    if (!managedIdentityMatches(listing, manifest, legacyRecordId)) {
      return { ...base, action: 'protected', reason: 'listing has left managed ownership state' };
    }
    if (!record || record.disposition === 'HOLD') {
      return isAcceptedNonReviewedPromotionState(listing)
        ? { ...base, action: 'unchanged' }
        : { ...base, action: 'protected', reason: 'non-promoted listing left its accepted managed state' };
    }
    if (record.disposition === 'READY_FOR_QA') {
      const expectedPromoted = expectedPromotedByLegacyId.get(legacyRecordId)!;
      if (listingMatchesExpected(listing, expectedPromoted)) {
        return { ...base, action: 'unchanged', expectedPromoted };
      }
      if (listing.isActive && isUnverifiedPreviewState(listing)) {
        return { ...base, action: 'promote', expectedPromoted };
      }
      return {
        ...base,
        action: 'protected',
        expectedPromoted,
        reason: 'reviewed listing is not an exact active preview or exact promoted record',
      };
    }
    if (record.disposition === 'DUPLICATE') {
      const target = listingByLegacyId.get(record.duplicateOfLegacyRecordId!)!;
      if (isExpectedRetiredState(listing, reviewSha256)) {
        return {
          ...base,
          action: 'unchanged',
          duplicateTargetListingId: target.id,
        };
      }
      if (isUnverifiedPreviewState(listing)) {
        return {
          ...base,
          action: 'retire-duplicate',
          duplicateTargetListingId: target.id,
        };
      }
      return {
        ...base,
        action: 'protected',
        duplicateTargetListingId: target.id,
        reason: 'duplicate listing is outside its exact preview or retired state',
      };
    }
    return { ...base, action: 'protected', reason: 'unsupported review disposition' };
  });

  const planByListingId = new Map(plannedListings.map((candidate) => [candidate.listingId, candidate]));
  const simulatedBatchListings = batchListings.map((listing): Listing => {
    const plan = planByListingId.get(listing.id)!;
    if (plan.disposition === 'READY_FOR_QA' && plan.expectedPromoted) {
      return { ...listing, ...plan.expectedPromoted } as Listing;
    }
    if (plan.disposition === 'DUPLICATE') {
      return {
        ...listing,
        isActive: false,
        verificationStatus: 'RETIRED',
        verificationMethod: `${REVIEW_METHOD_PREFIX}${reviewSha256}`,
        lastVerifiedAt: null,
      } as Listing;
    }
    return listing;
  });
  const simulatedById = new Map(simulatedBatchListings.map((listing) => [listing.id, listing]));
  const activeAfter = [
    ...externalActiveListings,
    ...simulatedBatchListings.filter(({ isActive }) => isActive),
  ];
  const duplicateKeyCounts = new Map<string, number>();
  activeAfter.forEach((listing) => {
    const key = safeDuplicateKey(listing);
    if (key) duplicateKeyCounts.set(key, (duplicateKeyCounts.get(key) || 0) + 1);
  });
  const canonicalIds = new Set(selectCanonicalListings(activeAfter).map(({ id }) => id));
  let duplicateConflicts = 0;
  plannedListings = plannedListings.map((candidate) => {
    if (candidate.disposition !== 'READY_FOR_QA' || candidate.action === 'protected') return candidate;
    const simulated = simulatedById.get(candidate.listingId)!;
    const duplicateKey = safeDuplicateKey(simulated);
    if (duplicateKey && (duplicateKeyCounts.get(duplicateKey) || 0) > 1) {
      duplicateConflicts += 1;
      return {
        ...candidate,
        action: 'protected',
        reason: 'reviewed listing conflicts with another active canonical identity',
      };
    }
    if (!isSeoEligibleListing(simulated) || !canonicalIds.has(simulated.id)) {
      return {
        ...candidate,
        action: 'protected',
        reason: 'promoted listing would fail standalone SEO eligibility',
      };
    }
    return candidate;
  });

  const finalPlanByListingId = new Map(
    plannedListings.map((candidate) => [candidate.listingId, candidate]),
  );
  const duplicateTargetByListingId = new Map<string, Listing>();
  duplicateRecords.forEach((record) => {
    const duplicate = listingByLegacyId.get(record.legacyRecordId)!;
    const target = simulatedById.get(listingByLegacyId.get(record.duplicateOfLegacyRecordId!)!.id)!;
    duplicateTargetByListingId.set(duplicate.id, target);
  });

  const plannedRoutes = routes.map((route): PlannedPromotionRoute => {
    const expected = expectedRoutes.get(route.key);
    const duplicateTarget = expected?.targetListingId
      ? duplicateTargetByListingId.get(expected.targetListingId)
      : undefined;
    const sourceTarget = expected?.targetListingId
      ? simulatedById.get(expected.targetListingId)
      : undefined;
    const sourceIsManagedRetirement = Boolean(
      sourceTarget && isManagedLegacyRetirementState(sourceTarget),
    );
    const expectedTargetListingId = duplicateTarget?.id || expected?.targetListingId || null;
    const expectedTargetPath = duplicateTarget
      ? `/listing/${duplicateTarget.slug}`
      : (sourceIsManagedRetirement ? null : expected?.targetPath || null);
    const finalTarget = expectedTargetListingId
      ? simulatedById.get(expectedTargetListingId) || externalActiveListings.find(({ id }) => (
        id === expectedTargetListingId
      ))
      : undefined;
    const expectedDisposition: 'PENDING' | 'REDIRECT' | 'GONE' = expected?.kind === 'country'
      ? 'PENDING'
      : (sourceIsManagedRetirement
        ? 'GONE'
        : (finalTarget?.isActive ? 'REDIRECT' : 'PENDING'));
    const base = {
      routeId: route.id,
      key: route.key,
      currentUpdatedAt: route.updatedAt,
      currentTargetListingId: route.targetListingId,
      currentTargetPath: route.targetPath,
      currentDisposition: route.disposition,
      expectedTargetListingId,
      expectedTargetPath,
      expectedDisposition,
    };
    if (!expected || (expectedTargetPath == null && expectedDisposition !== 'GONE')) {
      return { ...base, action: 'protected', reason: 'route is missing its manifest-derived target' };
    }
    const sourceTargetPlan = expected.targetListingId
      ? finalPlanByListingId.get(expected.targetListingId)
      : undefined;
    if (sourceTargetPlan?.action === 'protected') {
      return { ...base, action: 'protected', reason: 'route belongs to a protected listing' };
    }
    if (duplicateTarget && !duplicateTarget.isActive) {
      return { ...base, action: 'protected', reason: 'duplicate route target is not active' };
    }
    if (routeMatchesDesired(
      route,
      manifest,
      expected,
      expectedTargetListingId,
      expectedTargetPath,
      expectedDisposition,
    )) {
      return { ...base, action: 'unchanged' };
    }
    if (
      duplicateTarget
      && routeStructureMatches(route, manifest, expected)
      && ['PENDING', 'REDIRECT'].includes(route.disposition)
      && expectedDisposition === 'REDIRECT'
    ) {
      return { ...base, action: 'retarget' };
    }
    return {
      ...base,
      action: 'protected',
      reason: 'legacy route left its exact manifest or promoted state',
    };
  });

  const readyListingIds = new Set(
    readyRecords.map(({ legacyRecordId }) => listingByLegacyId.get(legacyRecordId)!.id),
  );
  const seoEligibleBeforeIds = new Set(
    [...externalActiveListings, ...batchListings.filter(({ isActive }) => isActive)]
      .filter(isSeoEligibleListing)
      .map(({ id }) => id),
  );
  const seoEligibleAfterIds = new Set(activeAfter.filter(isSeoEligibleListing).map(({ id }) => id));
  const readySeoEligible = [...readyListingIds].filter((id) => seoEligibleAfterIds.has(id)).length;
  const readyCanonical = [...readyListingIds].filter((id) => canonicalIds.has(id)).length;
  const duplicateTargetsActive = duplicateRecords.filter((record) => {
    const target = listingByLegacyId.get(record.duplicateOfLegacyRecordId!)!;
    return simulatedById.get(target.id)?.isActive;
  }).length;
  const listingsProtected = plannedListings.filter(({ action }) => action === 'protected').length;
  const routesProtected = plannedRoutes.filter(({ action }) => action === 'protected').length;
  const safety: ReviewPromotionSafety = {
    listingsTotal: batchListings.length,
    listingsActiveBefore: batchListings.filter(({ isActive }) => isActive).length,
    listingsActiveAfter: simulatedBatchListings.filter(({ isActive }) => isActive).length,
    listingsVerifiedAfter: simulatedBatchListings.filter(({ verificationStatus }) => (
      verificationStatus === 'VERIFIED'
    )).length,
    listingsRetiredAfter: simulatedBatchListings.filter(({ verificationStatus }) => (
      verificationStatus === 'RETIRED'
    )).length,
    readyRecords: readyRecords.length,
    duplicateRecords: duplicateRecords.length,
    readySeoEligible,
    readyCanonical,
    duplicateTargetsActive,
    nonReviewedAccepted: plannedListings.filter(({ disposition, action }) => (
      (!disposition || disposition === 'HOLD') && action === 'unchanged'
    )).length,
    listingsProtected,
    duplicateConflicts,
    unexpectedNewSeoEligible: [...seoEligibleAfterIds].filter((id) => (
      !seoEligibleBeforeIds.has(id) && !readyListingIds.has(id)
    )).length,
    routesTotal: routes.length,
    routesPendingAfter: plannedRoutes.filter(({ expectedDisposition: disposition }) => (
      disposition === 'PENDING'
    )).length,
    routesRedirectAfter: plannedRoutes.filter(({ expectedDisposition: disposition }) => (
      disposition === 'REDIRECT'
    )).length,
    routesGoneAfter: plannedRoutes.filter(({ expectedDisposition: disposition }) => (
      disposition === 'GONE'
    )).length,
    routesProtected,
  };
  const safeToApply = listingsProtected === 0
    && routesProtected === 0
    && duplicateConflicts === 0
    && readySeoEligible === readyRecords.length
    && readyCanonical === readyRecords.length
    && duplicateTargetsActive === duplicateRecords.length
    && safety.unexpectedNewSeoEligible === 0;

  return {
    batchId: manifest.batchId,
    manifestSha256,
    reviewSha256,
    reviewRecords: packet.records.length,
    dispositions: validation.summary.dispositions,
    listings: plannedListings,
    routes: plannedRoutes,
    safety,
    safeToApply,
  };
}

export async function applyReviewPromotion(
  options: BuildReviewPromotionOptions & { mode: 'apply' | 'resume' },
): Promise<ReviewPromotionApplyResult> {
  const { prisma, mode } = options;
  if (!(prisma instanceof PrismaClient)) {
    throw new Error('Review promotion writes require a PrismaClient transaction owner');
  }
  const operationNow = options.now || new Date();
  return prisma.$transaction(async (tx) => {
    const beforePlan = await buildReviewPromotionPlan({
      ...options,
      prisma: tx,
      now: operationNow,
    });
    if (!beforePlan.safeToApply) {
      throw new Error('Review promotion is blocked by protected or unsafe production state');
    }

    let listingsPromoted = 0;
    let duplicatesRetired = 0;
    for (const candidate of beforePlan.listings) {
      if (candidate.action === 'promote') {
        const expected = candidate.expectedPromoted!;
        const updated = await tx.listing.updateMany({
          where: {
            id: candidate.listingId,
            updatedAt: candidate.currentUpdatedAt,
            importBatchId: beforePlan.batchId,
            legacyRecordId: candidate.legacyRecordId,
            source: 'legacy',
            isActive: true,
            isClaimed: false,
            claimedAt: null,
            phoneVerified: false,
            userId: null,
            verificationStatus: 'UNVERIFIED',
            verificationMethod: null,
            lastVerifiedAt: null,
          },
          data: expected,
        });
        if (updated.count !== 1) throw new Error('Review promotion became stale before listing update');
        listingsPromoted += 1;
      }
      if (candidate.action === 'retire-duplicate') {
        const updated = await tx.listing.updateMany({
          where: {
            id: candidate.listingId,
            updatedAt: candidate.currentUpdatedAt,
            importBatchId: beforePlan.batchId,
            legacyRecordId: candidate.legacyRecordId,
            source: 'legacy',
            isActive: candidate.currentIsActive,
            isClaimed: false,
            claimedAt: null,
            phoneVerified: false,
            userId: null,
            verificationStatus: candidate.currentVerificationStatus,
            verificationMethod: candidate.currentVerificationMethod,
            lastVerifiedAt: candidate.currentLastVerifiedAt,
          },
          data: {
            isActive: false,
            verificationStatus: 'RETIRED',
            verificationMethod: `${REVIEW_METHOD_PREFIX}${beforePlan.reviewSha256}`,
            lastVerifiedAt: null,
          },
        });
        if (updated.count !== 1) throw new Error('Duplicate retirement became stale before listing update');
        duplicatesRetired += 1;
      }
    }

    let routesRetargeted = 0;
    for (const route of beforePlan.routes) {
      if (route.action !== 'retarget') continue;
      const updated = await tx.legacyRoute.updateMany({
        where: {
          id: route.routeId,
          key: route.key,
          updatedAt: route.currentUpdatedAt,
          importBatchId: beforePlan.batchId,
          targetListingId: route.currentTargetListingId,
          targetPath: route.currentTargetPath,
          disposition: route.currentDisposition,
        },
        data: {
          targetListingId: route.expectedTargetListingId,
          targetPath: route.expectedTargetPath,
          disposition: route.expectedDisposition,
        },
      });
      if (updated.count !== 1) throw new Error('Duplicate route retarget became stale before update');
      routesRetargeted += 1;
    }

    const afterPlan = await buildReviewPromotionPlan({
      ...options,
      prisma: tx,
      now: operationNow,
    });
    if (
      !afterPlan.safeToApply
      || afterPlan.listings.some(({ action }) => action !== 'unchanged')
      || afterPlan.routes.some(({ action }) => action !== 'unchanged')
    ) {
      throw new Error('Review promotion post-write invariants failed');
    }
    return {
      before: summarizeReviewPromotionPlan(beforePlan, mode, true, false),
      after: summarizeReviewPromotionPlan(
        afterPlan,
        mode,
        true,
        listingsPromoted > 0 || duplicatesRetired > 0 || routesRetargeted > 0,
      ),
      listingsPromoted,
      duplicatesRetired,
      routesRetargeted,
    };
  });
}

type CommandMode = PromotionMode | 'report';

interface ReviewPromotionArguments {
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
  '  npm run legacy:review-promote -- --dry-run --manifest <manifest.json> --review <review.json> --batch <id> --expected-records <count>',
  '  npm run legacy:review-promote -- --apply|--resume --manifest <manifest.json> --review <review.json> --batch <id> --expected-records <count> --confirm-manifest-sha <sha256> --confirm-review-sha <sha256>',
  '  node scripts/legacy/review-promote.js --dry-run|--apply|--resume --source-bucket <private-bucket> --source-prefix <prefix> --batch <id> --expected-records <count> [write confirmations]',
  '  npm run legacy:review-promote -- --report --batch <id>',
].join('\n');

function parseArguments(argv: string[]): ReviewPromotionArguments {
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
  return {
    mode: modes[0],
    manifestPath: values.get('--manifest'),
    reviewPath: values.get('--review'),
    sourceBucket: values.get('--source-bucket'),
    sourcePrefix: values.get('--source-prefix'),
    batchId: values.get('--batch'),
    confirmedManifestSha256: values.get('--confirm-manifest-sha'),
    confirmedReviewSha256: values.get('--confirm-review-sha'),
    expectedRecordCount: expectedRecordCountText === undefined
      ? undefined
      : Number(expectedRecordCountText),
  };
}

function assertBatchId(batchId: string | undefined): asserts batchId is string {
  if (!batchId || !/^[a-z0-9][a-z0-9._-]{2,100}$/.test(batchId)) {
    throw new Error('A valid explicit --batch value is required');
  }
}

function assertWriteEnabled(): void {
  if (process.env.LEGACY_REVIEW_PROMOTE_WRITE_ENABLED !== 'I_UNDERSTAND') {
    throw new Error(
      'Review promotion writes require LEGACY_REVIEW_PROMOTE_WRITE_ENABLED=I_UNDERSTAND',
    );
  }
  if (
    process.env.NODE_ENV === 'production'
    && process.env.LEGACY_REVIEW_PROMOTE_PRODUCTION_ENABLED !== 'I_UNDERSTAND_PRODUCTION'
  ) {
    throw new Error(
      'Production review promotion requires LEGACY_REVIEW_PROMOTE_PRODUCTION_ENABLED=I_UNDERSTAND_PRODUCTION',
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
  arguments_: ReviewPromotionArguments,
): Promise<LoadedReviewSource> {
  const usesS3 = Boolean(arguments_.sourceBucket || arguments_.sourcePrefix);
  if (!usesS3) {
    if (!arguments_.manifestPath || !arguments_.reviewPath) throw new Error(USAGE);
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Production review promotion requires the private S3 source');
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
    const options: BuildReviewPromotionOptions = {
      prisma,
      ...source,
      expectedRecordCount: arguments_.expectedRecordCount!,
    };
    if (arguments_.mode === 'dry-run') {
      const plan = await buildReviewPromotionPlan(options);
      console.log(JSON.stringify(summarizeReviewPromotionPlan(plan, 'dry-run', false), null, 2));
      return;
    }
    if (
      arguments_.confirmedManifestSha256 !== source.manifestSha256
      || arguments_.confirmedReviewSha256 !== source.reviewSha256
    ) {
      throw new Error('Apply and resume require both exact SHA-256 confirmations');
    }
    assertWriteEnabled();
    console.log(JSON.stringify(await applyReviewPromotion({
      ...options,
      mode: arguments_.mode,
    }), null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (/[/\\]review-promote\.(?:ts|js)$/.test(process.argv[1] || '')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy review promotion failed');
    process.exitCode = 1;
  });
}
