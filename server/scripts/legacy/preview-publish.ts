import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  PrismaClient,
  type LegacyRoute,
  type Listing,
  type Prisma,
} from '@prisma/client';
import { isSeoEligibleListing, listingDuplicateKey } from '../../src/utils/seo.js';
import {
  validateReviewPacket,
  type LegacyReviewPacket,
} from './review.js';
import {
  expectedReviewRoutes,
  type ExpectedReviewRoute,
} from './review-stage.js';
import { reportReviewActivation } from './review-activate.js';
import type { LegacyManifest } from './types.js';
import { validateManifest } from './validate.js';

type PreviewMode = 'dry-run' | 'apply' | 'resume';
type ListingAction = 'publish' | 'unchanged' | 'excluded' | 'protected';
type RouteAction = 'redirect' | 'unchanged' | 'protected';
type PreviewDatabase = PrismaClient | Prisma.TransactionClient;

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const REVIEW_METHOD_PREFIX = 'legacy-review:';

interface PlannedPreviewListing {
  listingId: string;
  legacyRecordId: number;
  currentUpdatedAt: Date;
  currentVerificationStatus: Listing['verificationStatus'];
  currentVerificationMethod: string | null;
  currentLastVerifiedAt: Date | null;
  action: ListingAction;
  reason?: string;
}

interface PlannedPreviewRoute {
  routeId: string;
  key: string;
  currentUpdatedAt: Date;
  action: RouteAction;
  expectedDisposition: 'PENDING' | 'REDIRECT';
  reason?: string;
}

export interface PreviewPublishSafety {
  listingsTotal: number;
  listingsActiveBefore: number;
  listingsActiveAfter: number;
  listingsUnverifiedActiveAfter: number;
  listingsVerifiedAfter: number;
  knownReviewExclusions: number;
  duplicateExclusions: number;
  listingsProtected: number;
  seoEligibleBefore: number;
  seoEligibleAfter: number;
  newlySeoEligible: number;
  routesTotal: number;
  routesPendingBefore: number;
  routesRedirectBefore: number;
  routesPendingAfter: number;
  routesRedirectAfter: number;
  routesProtected: number;
}

export interface PreviewPublishPlan {
  batchId: string;
  manifestSha256: string;
  reviewSha256: string;
  reviewRecords: number;
  listings: PlannedPreviewListing[];
  routes: PlannedPreviewRoute[];
  safety: PreviewPublishSafety;
  safeToApply: boolean;
}

export interface PreviewPublishSummary {
  mode: PreviewMode;
  batchId: string;
  manifestSha256: string;
  reviewSha256: string;
  reviewRecords: number;
  databaseWritesEnabled: boolean;
  productionStateChanged: boolean;
  safeToApply: boolean;
  listings: Record<ListingAction | 'total', number>;
  routes: Record<RouteAction | 'total', number>;
  safety: PreviewPublishSafety;
}

export interface PreviewPublishApplyResult {
  before: PreviewPublishSummary;
  after: PreviewPublishSummary;
  listingsPublished: number;
  routesRedirected: number;
}

type BuildPreviewPublishOptions = {
  prisma: PreviewDatabase;
  manifest: LegacyManifest;
  manifestSha256: string;
  review: unknown;
  reviewSha256: string;
  expectedRecordCount: number;
  now?: Date;
  strictExpectedCounts?: boolean;
};

function normalizeIdentityPart(value: string | null | undefined): string {
  return (value || '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function previewDuplicateKey(listing: Listing): string | null {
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

function isUnverifiedPreviewState(listing: Listing): boolean {
  return listing.verificationStatus === 'UNVERIFIED'
    && listing.verificationMethod == null
    && listing.lastVerifiedAt == null;
}

function isCurrentReviewedState(listing: Listing, reviewSha256: string): boolean {
  if (listing.verificationMethod !== `${REVIEW_METHOD_PREFIX}${reviewSha256}`) return false;
  if (listing.verificationStatus === 'PENDING') return listing.lastVerifiedAt == null;
  return listing.verificationStatus === 'VERIFIED' && listing.lastVerifiedAt != null;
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

function preferredListing(left: Listing, right: Listing): Listing {
  const score = (listing: Listing): number => (
    (listing.verificationStatus === 'VERIFIED' ? 100_000 : 0)
    + (listing.isActive ? 10_000 : 0)
    + Math.min(listing.description.trim().length, 2_000)
    + Math.min(listing.photos.length, 10) * 50
    + (listing.website ? 100 : 0)
    + (listing.phone ? 50 : 0)
  );
  const difference = score(left) - score(right);
  if (difference !== 0) return difference > 0 ? left : right;
  return (left.legacyRecordId || Number.MAX_SAFE_INTEGER)
    < (right.legacyRecordId || Number.MAX_SAFE_INTEGER)
    ? left
    : right;
}

export async function buildPreviewPublishPlan(
  options: BuildPreviewPublishOptions,
): Promise<PreviewPublishPlan> {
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
    throw new Error('Preview publication SHA-256 is invalid');
  }
  const manifestValidation = validateManifest(manifest, { strictExpectedCounts });
  if (manifestValidation.manifestSha256 !== manifestSha256) {
    throw new Error('Preview publication manifest hash mismatch');
  }
  const reviewValidation = validateReviewPacket(review, manifest, manifestSha256, {
    expectedRecordCount,
    now,
  });
  const packet = reviewValidation.packet;

  const [listings, routes, externalActiveListings] = await Promise.all([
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
  if (listings.length !== manifest.listings.length) {
    throw new Error('Imported listing batch does not match the preview manifest');
  }
  const listingByLegacyId = new Map(
    listings.map((listing) => [listing.legacyRecordId!, listing]),
  );
  if (
    listingByLegacyId.size !== manifest.listings.length
    || manifest.listings.some(({ legacyRecordId }) => !listingByLegacyId.has(legacyRecordId))
  ) {
    throw new Error('Imported listing identities do not match the preview manifest');
  }
  const expectedRoutes = expectedReviewRoutes(manifest, listingByLegacyId);
  if (
    routes.length !== expectedRoutes.size
    || routes.some(({ key }) => !expectedRoutes.has(key))
  ) {
    throw new Error('Imported route batch does not match the preview manifest');
  }

  const knownExcludedLegacyIds = new Set(
    packet.records
      .filter(({ disposition }) => disposition === 'DUPLICATE' || disposition === 'RETIRE')
      .map(({ legacyRecordId }) => legacyRecordId),
  );
  const listingById = new Map(listings.map((listing) => [listing.id, listing]));
  let plannedListings: PlannedPreviewListing[] = listings.map((listing) => {
    const legacyRecordId = listing.legacyRecordId!;
    const base = {
      listingId: listing.id,
      legacyRecordId,
      currentUpdatedAt: listing.updatedAt,
      currentVerificationStatus: listing.verificationStatus,
      currentVerificationMethod: listing.verificationMethod,
      currentLastVerifiedAt: listing.lastVerifiedAt,
    };
    if (!managedIdentityMatches(listing, manifest, legacyRecordId)) {
      return { ...base, action: 'protected', reason: 'listing has left managed ownership state' };
    }
    if (knownExcludedLegacyIds.has(legacyRecordId)) {
      if (!listing.isActive && isUnverifiedPreviewState(listing)) {
        return { ...base, action: 'excluded', reason: 'review packet excludes this identity' };
      }
      return { ...base, action: 'protected', reason: 'review-excluded listing is not inactive and unverified' };
    }
    const acceptedState = isUnverifiedPreviewState(listing)
      || isCurrentReviewedState(listing, reviewSha256);
    if (!acceptedState) {
      return { ...base, action: 'protected', reason: 'listing verification state is outside the reviewed preview boundary' };
    }
    return {
      ...base,
      action: listing.isActive ? 'unchanged' : 'publish',
    };
  });

  const externalDuplicateKeys = new Set(
    externalActiveListings
      .map(previewDuplicateKey)
      .filter((key): key is string => key != null),
  );
  plannedListings = plannedListings.map((candidate) => {
    if (!['publish', 'unchanged'].includes(candidate.action)) return candidate;
    const listing = listingById.get(candidate.listingId)!;
    const key = previewDuplicateKey(listing);
    if (!key || !externalDuplicateKeys.has(key)) return candidate;
    return listing.isActive
      ? { ...candidate, action: 'protected', reason: 'active preview now conflicts with an external active identity' }
      : { ...candidate, action: 'excluded', reason: 'external active listing has the same canonical identity' };
  });

  const eligibleByKey = new Map<string, PlannedPreviewListing[]>();
  plannedListings.forEach((candidate) => {
    if (!['publish', 'unchanged'].includes(candidate.action)) return;
    const key = previewDuplicateKey(listingById.get(candidate.listingId)!);
    if (!key) return;
    const group = eligibleByKey.get(key) || [];
    group.push(candidate);
    eligibleByKey.set(key, group);
  });
  const internalLosers = new Set<string>();
  eligibleByKey.forEach((group) => {
    if (group.length < 2) return;
    const winner = group
      .map(({ listingId }) => listingById.get(listingId)!)
      .reduce(preferredListing);
    group.forEach(({ listingId }) => {
      if (listingId !== winner.id) internalLosers.add(listingId);
    });
  });
  plannedListings = plannedListings.map((candidate) => {
    if (!internalLosers.has(candidate.listingId)) return candidate;
    const listing = listingById.get(candidate.listingId)!;
    return listing.isActive
      ? { ...candidate, action: 'protected', reason: 'active preview is no longer the canonical batch identity' }
      : { ...candidate, action: 'excluded', reason: 'another batch listing is the canonical identity' };
  });

  const candidateByListingId = new Map(
    plannedListings.map((candidate) => [candidate.listingId, candidate]),
  );
  const plannedRoutes = routes.map((route): PlannedPreviewRoute => {
    const expected = expectedRoutes.get(route.key);
    if (!routeStructureMatches(route, manifest, expected)) {
      return {
        routeId: route.id,
        key: route.key,
        currentUpdatedAt: route.updatedAt,
        action: 'protected',
        expectedDisposition: 'PENDING',
        reason: 'legacy route no longer matches the manifest structure',
      };
    }
    const target = expected?.targetListingId
      ? candidateByListingId.get(expected.targetListingId)
      : undefined;
    if (target?.action === 'protected') {
      return {
        routeId: route.id,
        key: route.key,
        currentUpdatedAt: route.updatedAt,
        action: 'protected',
        expectedDisposition: 'PENDING',
        reason: 'legacy route targets a protected listing',
      };
    }
    const shouldRedirect = Boolean(
      expected
      && (expected.kind === 'listing' || expected.kind === 'alias')
      && target
      && (target.action === 'publish' || target.action === 'unchanged'),
    );
    const expectedDisposition = shouldRedirect ? 'REDIRECT' : 'PENDING';
    if (route.disposition === expectedDisposition) {
      return {
        routeId: route.id,
        key: route.key,
        currentUpdatedAt: route.updatedAt,
        action: 'unchanged',
        expectedDisposition,
      };
    }
    if (shouldRedirect && route.disposition === 'PENDING') {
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
      reason: 'legacy route has left its exact pending or redirect state',
    };
  });

  const simulatedAfter = listings.map((listing) => {
    const action = candidateByListingId.get(listing.id)!.action;
    return action === 'publish' ? { ...listing, isActive: true } : listing;
  }) as Listing[];
  const seoEligibleBeforeIds = new Set(listings.filter(isSeoEligibleListing).map(({ id }) => id));
  const seoEligibleAfterIds = new Set(simulatedAfter.filter(isSeoEligibleListing).map(({ id }) => id));
  const routesRedirectAfter = plannedRoutes.filter(({ expectedDisposition }) => (
    expectedDisposition === 'REDIRECT'
  )).length;
  const listingsProtected = plannedListings.filter(({ action }) => action === 'protected').length;
  const routesProtected = plannedRoutes.filter(({ action }) => action === 'protected').length;
  const safety: PreviewPublishSafety = {
    listingsTotal: listings.length,
    listingsActiveBefore: listings.filter(({ isActive }) => isActive).length,
    listingsActiveAfter: simulatedAfter.filter(({ isActive }) => isActive).length,
    listingsUnverifiedActiveAfter: simulatedAfter.filter(({ isActive, verificationStatus }) => (
      isActive && verificationStatus === 'UNVERIFIED'
    )).length,
    listingsVerifiedAfter: simulatedAfter.filter(({ verificationStatus }) => (
      verificationStatus === 'VERIFIED'
    )).length,
    knownReviewExclusions: plannedListings.filter(({ legacyRecordId, action }) => (
      knownExcludedLegacyIds.has(legacyRecordId) && action === 'excluded'
    )).length,
    duplicateExclusions: plannedListings.filter(({ action, reason }) => (
      action === 'excluded' && reason?.includes('canonical identity')
    )).length,
    listingsProtected,
    seoEligibleBefore: seoEligibleBeforeIds.size,
    seoEligibleAfter: seoEligibleAfterIds.size,
    newlySeoEligible: [...seoEligibleAfterIds].filter((id) => !seoEligibleBeforeIds.has(id)).length,
    routesTotal: routes.length,
    routesPendingBefore: routes.filter(({ disposition }) => disposition === 'PENDING').length,
    routesRedirectBefore: routes.filter(({ disposition }) => disposition === 'REDIRECT').length,
    routesPendingAfter: routes.length - routesRedirectAfter,
    routesRedirectAfter,
    routesProtected,
  };
  const safeToApply = listingsProtected === 0
    && routesProtected === 0
    && safety.newlySeoEligible === 0
    && (
      safety.listingsActiveAfter
      + plannedListings.filter(({ action }) => action === 'excluded').length
      === listings.length
    );

  return {
    batchId: manifest.batchId,
    manifestSha256,
    reviewSha256,
    reviewRecords: packet.records.length,
    listings: plannedListings,
    routes: plannedRoutes,
    safety,
    safeToApply,
  };
}

export function summarizePreviewPublishPlan(
  plan: PreviewPublishPlan,
  mode: PreviewMode,
  databaseWritesEnabled: boolean,
  productionStateChanged = false,
): PreviewPublishSummary {
  const listingCounts: Record<ListingAction | 'total', number> = {
    total: plan.listings.length,
    publish: 0,
    unchanged: 0,
    excluded: 0,
    protected: 0,
  };
  plan.listings.forEach(({ action }) => { listingCounts[action] += 1; });
  const routeCounts: Record<RouteAction | 'total', number> = {
    total: plan.routes.length,
    redirect: 0,
    unchanged: 0,
    protected: 0,
  };
  plan.routes.forEach(({ action }) => { routeCounts[action] += 1; });
  return {
    mode,
    batchId: plan.batchId,
    manifestSha256: plan.manifestSha256,
    reviewSha256: plan.reviewSha256,
    reviewRecords: plan.reviewRecords,
    databaseWritesEnabled,
    productionStateChanged,
    safeToApply: plan.safeToApply,
    listings: listingCounts,
    routes: routeCounts,
    safety: plan.safety,
  };
}

export async function applyPreviewPublish(
  options: BuildPreviewPublishOptions & { mode: 'apply' | 'resume' },
): Promise<PreviewPublishApplyResult> {
  const { prisma, mode } = options;
  if (!(prisma instanceof PrismaClient)) {
    throw new Error('Preview publication writes require a PrismaClient transaction owner');
  }
  const operationNow = options.now || new Date();
  return prisma.$transaction(async (tx) => {
    const beforePlan = await buildPreviewPublishPlan({
      ...options,
      prisma: tx,
      now: operationNow,
    });
    if (!beforePlan.safeToApply) {
      throw new Error('Preview publication is blocked by protected production state');
    }
    let listingsPublished = 0;
    for (const candidate of beforePlan.listings) {
      if (candidate.action !== 'publish') continue;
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
          verificationStatus: candidate.currentVerificationStatus,
          verificationMethod: candidate.currentVerificationMethod,
          lastVerifiedAt: candidate.currentLastVerifiedAt,
        },
        data: { isActive: true },
      });
      if (updated.count !== 1) throw new Error('Preview publication became stale before listing update');
      listingsPublished += 1;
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
      if (updated.count !== 1) throw new Error('Preview publication became stale before route update');
      routesRedirected += 1;
    }
    const afterPlan = await buildPreviewPublishPlan({
      ...options,
      prisma: tx,
      now: operationNow,
    });
    if (
      !afterPlan.safeToApply
      || afterPlan.listings.some(({ action }) => action === 'publish' || action === 'protected')
      || afterPlan.routes.some(({ action }) => action !== 'unchanged')
    ) {
      throw new Error('Preview publication post-write invariants failed');
    }
    return {
      before: summarizePreviewPublishPlan(beforePlan, mode, true, false),
      after: summarizePreviewPublishPlan(
        afterPlan,
        mode,
        true,
        listingsPublished > 0 || routesRedirected > 0,
      ),
      listingsPublished,
      routesRedirected,
    };
  });
}

type CommandMode = PreviewMode | 'report';

interface PreviewPublishArguments {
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
  '  npm run legacy:publish-preview -- --dry-run --manifest <manifest.json> --review <review.json> --batch <id> --expected-records <count>',
  '  npm run legacy:publish-preview -- --apply|--resume --manifest <manifest.json> --review <review.json> --batch <id> --expected-records <count> --confirm-manifest-sha <sha256> --confirm-review-sha <sha256>',
  '  node scripts/legacy/preview-publish.js --dry-run|--apply|--resume --source-bucket <private-bucket> --source-prefix <prefix> --batch <id> --expected-records <count> [write confirmations]',
  '  npm run legacy:publish-preview -- --report --batch <id>',
].join('\n');

function parseArguments(argv: string[]): PreviewPublishArguments {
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
  if (process.env.LEGACY_PREVIEW_PUBLISH_WRITE_ENABLED !== 'I_UNDERSTAND') {
    throw new Error(
      'Preview publication writes require LEGACY_PREVIEW_PUBLISH_WRITE_ENABLED=I_UNDERSTAND',
    );
  }
  if (
    process.env.NODE_ENV === 'production'
    && process.env.LEGACY_PREVIEW_PUBLISH_PRODUCTION_ENABLED !== 'I_UNDERSTAND_PRODUCTION'
  ) {
    throw new Error(
      'Production preview publication requires LEGACY_PREVIEW_PUBLISH_PRODUCTION_ENABLED=I_UNDERSTAND_PRODUCTION',
    );
  }
}

interface LoadedPreviewSource {
  manifest: LegacyManifest;
  manifestSha256: string;
  review: LegacyReviewPacket;
  reviewSha256: string;
}

function parseSourceBytes(manifestBytes: Buffer, reviewBytes: Buffer): LoadedPreviewSource {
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
    throw new Error('Private preview source object is missing or too large');
  }
  const bytes = Buffer.from(await response.Body.transformToByteArray());
  if (bytes.length === 0 || bytes.length > maxBytes) {
    throw new Error('Private preview source object is empty or too large');
  }
  return bytes;
}

async function loadPreviewSource(arguments_: PreviewPublishArguments): Promise<LoadedPreviewSource> {
  const usesS3 = Boolean(arguments_.sourceBucket || arguments_.sourcePrefix);
  if (!usesS3) {
    if (!arguments_.manifestPath || !arguments_.reviewPath) throw new Error(USAGE);
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Production preview publication requires the private S3 source');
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
    throw new Error('Use local preview files or private S3 source arguments, never both');
  }
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(arguments_.sourceBucket)) {
    throw new Error('Invalid private source bucket name');
  }
  const sourcePrefix = arguments_.sourcePrefix.replace(/^\/+|\/+$/g, '');
  if (!/^[a-z0-9][a-z0-9/_-]{0,200}$/.test(sourcePrefix)) {
    throw new Error('Invalid private source prefix');
  }
  if (arguments_.sourceBucket === process.env.S3_UPLOADS_BUCKET) {
    throw new Error('The private preview source may not use the public uploads bucket');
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
    const source = await loadPreviewSource(arguments_);
    if (source.manifest.batchId !== arguments_.batchId) {
      throw new Error('The explicit batch does not match the preview manifest');
    }
    const options: BuildPreviewPublishOptions = {
      prisma,
      ...source,
      expectedRecordCount: arguments_.expectedRecordCount!,
    };
    if (arguments_.mode === 'dry-run') {
      const plan = await buildPreviewPublishPlan(options);
      console.log(JSON.stringify(summarizePreviewPublishPlan(plan, 'dry-run', false), null, 2));
      return;
    }
    if (
      arguments_.confirmedManifestSha256 !== source.manifestSha256
      || arguments_.confirmedReviewSha256 !== source.reviewSha256
    ) {
      throw new Error('Apply and resume require both exact SHA-256 confirmations');
    }
    assertWriteEnabled();
    console.log(JSON.stringify(await applyPreviewPublish({
      ...options,
      mode: arguments_.mode,
    }), null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (/[/\\]preview-publish\.(?:ts|js)$/.test(process.argv[1] || '')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy preview publication failed');
    process.exitCode = 1;
  });
}
