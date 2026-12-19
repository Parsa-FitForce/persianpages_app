import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  PrismaClient,
  type LegacyRoute,
  type Listing,
  type Prisma,
} from '@prisma/client';
import type {
  LegacyImageAsset,
  LegacyListingManifestRecord,
  LegacyManifest,
} from './types.js';
import { validateManifest } from './validate.js';

export type ImportMode = 'dry-run' | 'apply' | 'resume';
export type PlanAction = 'create' | 'update' | 'unchanged' | 'protected';
export type ImageAction = 'upload' | 'existing';

type ExistingListing = Listing;

export interface LegacyImageStore {
  readonly kind: 'local' | 's3';
  urlFor(asset: LegacyImageAsset): string;
  inspect(asset: LegacyImageAsset): Promise<ImageAction>;
  ensure(asset: LegacyImageAsset, sourcePath: string): Promise<ImageAction>;
}

export interface PlannedListing {
  record: LegacyListingManifestRecord;
  categoryId: string;
  slug: string;
  expectedPhotoUrls: string[];
  existing: ExistingListing | null;
  action: PlanAction;
  reason?: string;
}

export interface PlannedRoute {
  key: string;
  source: string;
  kind: 'listing' | 'alias' | 'country';
  legacyListingId: number | null;
  targetLegacyRecordId: number | null;
  targetPath: string;
  action: PlanAction;
  reason?: string;
}

export interface LegacyImportPlan {
  batchId: string;
  manifestSha256: string;
  listings: PlannedListing[];
  routes: PlannedRoute[];
  imageActions: Array<{
    legacyRecordId: number;
    asset: LegacyImageAsset;
    sourcePath: string;
    action: ImageAction;
  }>;
}

export interface LegacyImportSummary {
  mode: ImportMode;
  batchId: string;
  manifestSha256: string;
  databaseWritesEnabled: boolean;
  listings: Record<PlanAction | 'total', number>;
  routes: Record<PlanAction | 'total', number> & {
    listing: number;
    alias: number;
    country: number;
  };
  images: Record<ImageAction | 'total', number>;
}

export interface LegacyImportApplyResult {
  before: LegacyImportSummary;
  after: LegacyImportSummary;
  listingOutcomes: Array<{
    legacyRecordId: number;
    outcome: PlanAction;
  }>;
}

const MANAGED_LISTING_FIELDS = [
  'slug',
  'title',
  'titleEn',
  'description',
  'phone',
  'address',
  'city',
  'country',
  'latitude',
  'longitude',
  'website',
  'photos',
  'isActive',
  'source',
  'isClaimed',
  'claimedAt',
  'phoneVerified',
  'legacySource',
  'legacyRecordId',
  'legacyCategoryId',
  'legacyCategoryLabel',
  'legacyAddedAt',
  'legacyUpdatedAt',
  'verificationStatus',
  'verificationMethod',
  'lastVerifiedAt',
  'contentUpdatedAt',
  'importBatchId',
  'userId',
  'categoryId',
] as const;

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function dateOrNull(value: string | null): Date | null {
  return value ? new Date(value) : null;
}

function normalizeComparable(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalizeComparable);
  return value;
}

function formatAddress(record: LegacyListingManifestRecord): string {
  return [record.unit, record.address, record.postalCode]
    .filter((value): value is string => Boolean(value))
    .join(', ');
}

function expectedListingData(
  record: LegacyListingManifestRecord,
  categoryId: string,
  slug: string,
  photoUrls: string[],
  batchId: string,
): Prisma.ListingUncheckedCreateInput {
  return {
    slug,
    title: record.title,
    titleEn: record.titleEn,
    description: record.description || record.descriptionEn || '',
    phone: record.phone,
    address: formatAddress(record),
    city: record.city.nameFa,
    country: record.country.nameFa,
    latitude: record.latitude,
    longitude: record.longitude,
    website: record.website,
    photos: photoUrls,
    phoneVerified: false,
    isActive: false,
    source: 'legacy',
    isClaimed: false,
    claimedAt: null,
    legacySource: record.legacySource,
    legacyRecordId: record.legacyRecordId,
    legacyCategoryId: record.primaryCategory.legacyId,
    legacyCategoryLabel: record.primaryCategory.nameFa,
    legacyAddedAt: dateOrNull(record.legacyAddedAt),
    legacyUpdatedAt: dateOrNull(record.legacyUpdatedAt),
    verificationStatus: 'UNVERIFIED',
    verificationMethod: null,
    lastVerifiedAt: null,
    contentUpdatedAt: dateOrNull(record.contentUpdatedAt),
    importBatchId: batchId,
    userId: null,
    categoryId,
  };
}

function managedListingMatches(
  existing: ExistingListing,
  expected: Prisma.ListingUncheckedCreateInput,
): boolean {
  return MANAGED_LISTING_FIELDS.every((field) => (
    JSON.stringify(normalizeComparable(existing[field]))
    === JSON.stringify(normalizeComparable(expected[field]))
  ));
}

function isProtectedListing(existing: ExistingListing, batchId: string): boolean {
  return !(
    existing.source === 'legacy'
    && existing.importBatchId === batchId
    && existing.isActive === false
    && existing.isClaimed === false
    && existing.phoneVerified === false
    && existing.verificationStatus === 'UNVERIFIED'
    && existing.userId == null
  );
}

function stableSlugFallback(base: string, legacyRecordId: number, attempt = 0): string {
  const suffix = attempt === 0
    ? `legacy-${legacyRecordId}`
    : `legacy-${legacyRecordId}-${attempt}`;
  return `${base.slice(0, Math.max(1, 100 - suffix.length - 1))}-${suffix}`;
}

function normalizeAlias(value: string | null): string | null {
  if (!value) return null;
  const normalized = value.trim().replace(/^\/+|\/+$/g, '').toLocaleLowerCase('en-US');
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(normalized)) {
    throw new Error('Legacy alias is outside the allowlisted slug format');
  }
  return normalized;
}

function routeMatches(
  existing: LegacyRoute,
  expected: PlannedRoute,
  targetListingId: string | null,
  batchId: string,
): boolean {
  return existing.source === expected.source
    && existing.kind === expected.kind
    && existing.legacyListingId === expected.legacyListingId
    && existing.targetListingId === targetListingId
    && existing.targetPath === expected.targetPath
    && existing.disposition === 'PENDING'
    && existing.importBatchId === batchId;
}

function routeIsProtected(existing: LegacyRoute, batchId: string, source: string): boolean {
  return existing.source !== source
    || existing.importBatchId !== batchId
    || existing.disposition !== 'PENDING';
}

function increment<T extends string>(record: Record<T, number>, key: T): void {
  record[key] += 1;
}

export class LocalLegacyImageStore implements LegacyImageStore {
  readonly kind = 'local' as const;

  constructor(private readonly root: string) {}

  private destination(asset: LegacyImageAsset): string {
    const resolvedRoot = path.resolve(this.root);
    const destination = path.resolve(resolvedRoot, asset.storageKey.replace(/^uploads\//, ''));
    if (!destination.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new Error('Legacy image destination escaped the upload root');
    }
    return destination;
  }

  urlFor(asset: LegacyImageAsset): string {
    return `/${asset.storageKey}`;
  }

  async inspect(asset: LegacyImageAsset): Promise<ImageAction> {
    try {
      const bytes = await readFile(this.destination(asset));
      if (sha256(bytes) !== asset.sha256) {
        throw new Error(`Existing local legacy image hash mismatch for ${asset.storageKey}`);
      }
      return 'existing';
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'upload';
      throw error;
    }
  }

  async ensure(asset: LegacyImageAsset, sourcePath: string): Promise<ImageAction> {
    const action = await this.inspect(asset);
    if (action === 'existing') return action;
    const destination = this.destination(asset);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(sourcePath, destination);
    const copied = await readFile(destination);
    if (sha256(copied) !== asset.sha256) {
      throw new Error(`Copied legacy image hash mismatch for ${asset.storageKey}`);
    }
    return 'upload';
  }
}

export class S3LegacyImageStore implements LegacyImageStore {
  readonly kind = 's3' as const;
  private readonly client: S3Client;

  constructor(
    private readonly bucket: string,
    private readonly region: string,
    client?: S3Client,
  ) {
    this.client = client || new S3Client({ region });
  }

  urlFor(asset: LegacyImageAsset): string {
    return `https://${this.bucket}.s3.${this.region}.amazonaws.com/${asset.storageKey}`;
  }

  async inspect(asset: LegacyImageAsset): Promise<ImageAction> {
    try {
      const response = await this.client.send(new HeadObjectCommand({
        Bucket: this.bucket,
        Key: asset.storageKey,
      }));
      if (
        response.ContentLength !== asset.bytes
        || response.Metadata?.sha256 !== asset.sha256
      ) {
        throw new Error(`Existing S3 legacy image metadata mismatch for ${asset.storageKey}`);
      }
      return 'existing';
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      const name = (error as { name?: string }).name;
      if (status === 404 || name === 'NotFound' || name === 'NoSuchKey') return 'upload';
      throw error;
    }
  }

  async ensure(asset: LegacyImageAsset, sourcePath: string): Promise<ImageAction> {
    const action = await this.inspect(asset);
    if (action === 'existing') return action;
    const bytes = await readFile(sourcePath);
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: asset.storageKey,
      Body: bytes,
      ContentType: 'image/webp',
      CacheControl: 'public, max-age=31536000, immutable',
      Metadata: { sha256: asset.sha256 },
    }));
    await this.inspect(asset);
    return 'upload';
  }
}

async function verifySourceImage(
  imageDirectory: string,
  record: LegacyListingManifestRecord,
  asset: LegacyImageAsset,
): Promise<string> {
  const root = path.resolve(imageDirectory);
  const sourcePath = path.resolve(root, String(record.legacyRecordId), `${asset.sha256}.webp`);
  if (!sourcePath.startsWith(`${root}${path.sep}`)) {
    throw new Error('Legacy image source escaped the extraction root');
  }
  const info = await stat(sourcePath);
  if (!info.isFile() || info.size !== asset.bytes) {
    throw new Error(`Legacy image size mismatch for ${asset.storageKey}`);
  }
  const bytes = await readFile(sourcePath);
  if (sha256(bytes) !== asset.sha256) {
    throw new Error(`Legacy image hash mismatch for ${asset.storageKey}`);
  }
  return sourcePath;
}

export async function buildImportPlan(options: {
  prisma: PrismaClient;
  manifest: LegacyManifest;
  manifestSha256: string;
  imageDirectory: string;
  imageStore: LegacyImageStore;
  strictExpectedCounts?: boolean;
}): Promise<LegacyImportPlan> {
  const {
    prisma,
    manifest,
    manifestSha256,
    imageDirectory,
    imageStore,
    strictExpectedCounts = true,
  } = options;
  const validation = validateManifest(manifest, { strictExpectedCounts });
  if (validation.manifestSha256 !== manifestSha256) {
    throw new Error('Manifest hash does not match the validated canonical manifest');
  }

  const records = [...manifest.listings].sort((a, b) => a.legacyRecordId - b.legacyRecordId);
  const categorySlugs = [...new Set(records.map((record) => record.primaryCategory.modernCategorySlug))];
  const categories = await prisma.category.findMany({
    where: { slug: { in: categorySlugs } },
    select: { id: true, slug: true },
  });
  const categoryIds = new Map(categories.map((category) => [category.slug, category.id]));
  const missingCategories = categorySlugs.filter((slug) => !categoryIds.has(slug));
  if (missingCategories.length > 0) {
    throw new Error(`Missing modern categories: ${missingCategories.join(', ')}`);
  }

  const legacyIds = records.map((record) => record.legacyRecordId);
  const existingListings = await prisma.listing.findMany({
    where: {
      legacySource: manifest.source.site,
      legacyRecordId: { in: legacyIds },
    },
  });
  const existingByLegacyId = new Map(
    existingListings.map((listing) => [listing.legacyRecordId!, listing]),
  );
  const occupiedSlugs = await prisma.listing.findMany({
    where: { slug: { not: null } },
    select: { id: true, slug: true },
  });
  const reservedSlugs = new Map(
    occupiedSlugs.map((listing) => [listing.slug!, listing.id]),
  );

  const listings: PlannedListing[] = [];
  const imageActions: LegacyImportPlan['imageActions'] = [];
  for (const record of records) {
    const existing = existingByLegacyId.get(record.legacyRecordId) || null;
    let slug = existing?.slug || record.slugCandidate;
    const owner = reservedSlugs.get(slug);
    if (owner && owner !== existing?.id) {
      let attempt = 0;
      do {
        slug = stableSlugFallback(record.slugCandidate, record.legacyRecordId, attempt);
        attempt += 1;
      } while (reservedSlugs.has(slug));
    }
    reservedSlugs.set(slug, existing?.id || `planned:${record.legacyRecordId}`);

    const categoryId = categoryIds.get(record.primaryCategory.modernCategorySlug)!;
    const expectedPhotoUrls = record.images.map((asset) => imageStore.urlFor(asset));
    const expected = expectedListingData(
      record,
      categoryId,
      slug,
      expectedPhotoUrls,
      manifest.batchId,
    );
    let action: PlanAction = 'create';
    let reason: string | undefined;
    if (existing) {
      if (isProtectedListing(existing, manifest.batchId)) {
        action = 'protected';
        reason = 'existing listing has left the managed staging state';
      } else if (managedListingMatches(existing, expected)) {
        action = 'unchanged';
      } else {
        action = 'update';
      }
    }
    listings.push({ record, categoryId, slug, expectedPhotoUrls, existing, action, reason });

    for (const asset of record.images) {
      const sourcePath = await verifySourceImage(imageDirectory, record, asset);
      imageActions.push({
        legacyRecordId: record.legacyRecordId,
        asset,
        sourcePath,
        action: await imageStore.inspect(asset),
      });
    }
  }

  const targetByLegacyId = new Map(
    listings.map((listing) => [listing.record.legacyRecordId, listing]),
  );
  const plannedRoutes: Omit<PlannedRoute, 'action' | 'reason'>[] = [];
  for (const listing of listings) {
    plannedRoutes.push({
      key: `${manifest.source.site}:listing:${listing.record.legacyRecordId}`,
      source: manifest.source.site,
      kind: 'listing',
      legacyListingId: listing.record.legacyRecordId,
      targetLegacyRecordId: listing.record.legacyRecordId,
      targetPath: `/listing/${listing.slug}`,
    });
    const alias = normalizeAlias(listing.record.legacyAlias);
    if (alias) {
      plannedRoutes.push({
        key: `${manifest.source.site}:alias:${alias}`,
        source: manifest.source.site,
        kind: 'alias',
        legacyListingId: null,
        targetLegacyRecordId: listing.record.legacyRecordId,
        targetPath: `/listing/${listing.slug}`,
      });
    }
  }
  for (const country of new Map(
    listings.map(({ record }) => [record.country.code, record.country]),
  ).values()) {
    plannedRoutes.push({
      key: `${manifest.source.site}:country:${country.code}`,
      source: manifest.source.site,
      kind: 'country',
      legacyListingId: null,
      targetLegacyRecordId: null,
      targetPath: `/browse/${country.slug}`,
    });
  }
  if (new Set(plannedRoutes.map((route) => route.key)).size !== plannedRoutes.length) {
    throw new Error('Legacy route plan contains duplicate keys');
  }

  const existingRoutes = await prisma.legacyRoute.findMany({
    where: {
      OR: [
        { key: { in: plannedRoutes.map((route) => route.key) } },
        { source: manifest.source.site, legacyListingId: { in: legacyIds } },
      ],
    },
  });
  const existingRouteByKey = new Map(existingRoutes.map((route) => [route.key, route]));
  const existingListingRouteByLegacyId = new Map(
    existingRoutes
      .filter((route) => (
        route.source === manifest.source.site && route.legacyListingId != null
      ))
      .map((route) => [route.legacyListingId!, route]),
  );
  const routes: PlannedRoute[] = plannedRoutes.map((route) => {
    const existing = existingRouteByKey.get(route.key)
      || (route.legacyListingId != null
        ? existingListingRouteByLegacyId.get(route.legacyListingId)
        : undefined);
    const target = route.targetLegacyRecordId == null
      ? null
      : targetByLegacyId.get(route.targetLegacyRecordId)?.existing?.id || null;
    if (!existing) return { ...route, action: 'create' };
    if (
      existing.key !== route.key
      || routeIsProtected(existing, manifest.batchId, manifest.source.site)
    ) {
      return {
        ...route,
        action: 'protected',
        reason: 'existing route is outside the managed pending batch state',
      };
    }
    if (routeMatches(existing, { ...route, action: 'unchanged' }, target, manifest.batchId)) {
      return { ...route, action: 'unchanged' };
    }
    return { ...route, action: 'update' };
  });

  return {
    batchId: manifest.batchId,
    manifestSha256,
    listings,
    routes,
    imageActions,
  };
}

export function summarizeImportPlan(
  plan: LegacyImportPlan,
  mode: ImportMode,
  databaseWritesEnabled: boolean,
): LegacyImportSummary {
  const listings: LegacyImportSummary['listings'] = {
    total: plan.listings.length,
    create: 0,
    update: 0,
    unchanged: 0,
    protected: 0,
  };
  plan.listings.forEach(({ action }) => increment(listings, action));
  const routes: LegacyImportSummary['routes'] = {
    total: plan.routes.length,
    create: 0,
    update: 0,
    unchanged: 0,
    protected: 0,
    listing: 0,
    alias: 0,
    country: 0,
  };
  plan.routes.forEach(({ action, kind }) => {
    increment(routes, action);
    routes[kind] += 1;
  });
  const images: LegacyImportSummary['images'] = {
    total: plan.imageActions.length,
    upload: 0,
    existing: 0,
  };
  plan.imageActions.forEach(({ action }) => increment(images, action));
  return {
    mode,
    batchId: plan.batchId,
    manifestSha256: plan.manifestSha256,
    databaseWritesEnabled,
    listings,
    routes,
    images,
  };
}

function updateData(expected: Prisma.ListingUncheckedCreateInput): Prisma.ListingUncheckedUpdateInput {
  const { photos: _photos, ...data } = expected;
  return data;
}

export async function applyImportPlan(options: {
  prisma: PrismaClient;
  plan: LegacyImportPlan;
  manifest: LegacyManifest;
  imageDirectory: string;
  imageStore: LegacyImageStore;
  mode: 'apply' | 'resume';
  strictExpectedCounts?: boolean;
}): Promise<LegacyImportApplyResult> {
  const {
    prisma,
    plan,
    manifest,
    imageDirectory,
    imageStore,
    mode,
    strictExpectedCounts = true,
  } = options;
  const validation = validateManifest(manifest, { strictExpectedCounts });
  if (
    validation.manifestSha256 !== plan.manifestSha256
    || manifest.batchId !== plan.batchId
  ) {
    throw new Error('Import plan no longer matches the validated manifest');
  }
  const protectedListings = plan.listings.filter(({ action }) => action === 'protected').length;
  const protectedRoutes = plan.routes.filter(({ action }) => action === 'protected').length;
  if (protectedListings > 0 || protectedRoutes > 0) {
    throw new Error(
      `Import blocked by protected state: ${protectedListings} listings, ${protectedRoutes} routes`,
    );
  }
  const before = summarizeImportPlan(plan, mode, true);
  const listingOutcomes = plan.listings.map(({ record, action }) => ({
    legacyRecordId: record.legacyRecordId,
    outcome: action,
  }));

  const routeByRecord = new Map<number, PlannedRoute[]>();
  const countryRoutes: PlannedRoute[] = [];
  for (const route of plan.routes) {
    if (route.targetLegacyRecordId == null) {
      countryRoutes.push(route);
      continue;
    }
    const routes = routeByRecord.get(route.targetLegacyRecordId) || [];
    routes.push(route);
    routeByRecord.set(route.targetLegacyRecordId, routes);
  }

  for (const planned of plan.listings) {
    const expected = expectedListingData(
      planned.record,
      planned.categoryId,
      planned.slug,
      planned.expectedPhotoUrls,
      plan.batchId,
    );
    const saved = await prisma.$transaction(async (tx) => {
      const provenance = {
        legacySource_legacyRecordId: {
          legacySource: planned.record.legacySource,
          legacyRecordId: planned.record.legacyRecordId,
        },
      };
      const current = await tx.listing.findUnique({ where: provenance });
      if (current && isProtectedListing(current, plan.batchId)) {
        throw new Error(`Import plan became stale at legacy record ${planned.record.legacyRecordId}`);
      }
      let listing: Listing;
      if (planned.action === 'unchanged') {
        if (!current || !managedListingMatches(current, expected)) {
          throw new Error(`Import plan became stale at legacy record ${planned.record.legacyRecordId}`);
        }
        listing = current;
      } else {
        listing = await tx.listing.upsert({
          where: provenance,
          create: { ...expected, photos: [] },
          update: updateData(expected),
        });
      }
      for (const route of routeByRecord.get(planned.record.legacyRecordId) || []) {
        const currentRoute = await tx.legacyRoute.findUnique({ where: { key: route.key } });
        if (
          currentRoute
          && routeIsProtected(currentRoute, plan.batchId, route.source)
        ) {
          throw new Error(`Import ${route.kind} route plan became stale`);
        }
        if (route.action === 'unchanged') {
          if (!currentRoute || !routeMatches(currentRoute, route, listing.id, plan.batchId)) {
            throw new Error(`Import ${route.kind} route plan became stale`);
          }
          continue;
        }
        await tx.legacyRoute.upsert({
          where: { key: route.key },
          create: {
            key: route.key,
            source: route.source,
            kind: route.kind,
            legacyListingId: route.legacyListingId,
            targetListingId: listing.id,
            targetPath: route.targetPath,
            disposition: 'PENDING',
            importBatchId: plan.batchId,
          },
          update: {
            kind: route.kind,
            legacyListingId: route.legacyListingId,
            targetListingId: listing.id,
            targetPath: route.targetPath,
            disposition: 'PENDING',
            importBatchId: plan.batchId,
          },
        });
      }
      return listing;
    });

    const images = plan.imageActions.filter(
      ({ legacyRecordId }) => legacyRecordId === planned.record.legacyRecordId,
    );
    for (const image of images) {
      await imageStore.ensure(image.asset, image.sourcePath);
    }
    if (JSON.stringify(saved.photos) !== JSON.stringify(planned.expectedPhotoUrls)) {
      await prisma.listing.update({
        where: { id: saved.id },
        data: { photos: planned.expectedPhotoUrls },
      });
    }
  }

  for (const route of countryRoutes) {
    const currentRoute = await prisma.legacyRoute.findUnique({ where: { key: route.key } });
    if (currentRoute && routeIsProtected(currentRoute, plan.batchId, route.source)) {
      throw new Error(`Import ${route.kind} route plan became stale`);
    }
    if (route.action === 'unchanged') {
      if (!currentRoute || !routeMatches(currentRoute, route, null, plan.batchId)) {
        throw new Error(`Import ${route.kind} route plan became stale`);
      }
      continue;
    }
    await prisma.legacyRoute.upsert({
      where: { key: route.key },
      create: {
        key: route.key,
        source: route.source,
        kind: route.kind,
        targetPath: route.targetPath,
        disposition: 'PENDING',
        importBatchId: plan.batchId,
      },
      update: {
        kind: route.kind,
        legacyListingId: null,
        targetListingId: null,
        targetPath: route.targetPath,
        disposition: 'PENDING',
        importBatchId: plan.batchId,
      },
    });
  }

  const refreshed = await buildImportPlan({
    prisma,
    manifest,
    manifestSha256: plan.manifestSha256,
    imageDirectory,
    imageStore,
    strictExpectedCounts,
  });
  return {
    before,
    after: summarizeImportPlan(refreshed, mode, true),
    listingOutcomes,
  };
}

export async function reportImportBatch(prisma: PrismaClient, batchId: string): Promise<{
  batchId: string;
  listings: {
    total: number;
    active: number;
    inactive: number;
    photos: number;
    verificationStatuses: Array<{ verificationStatus: string; count: number }>;
  };
  routes: {
    total: number;
    dispositions: Array<{ disposition: string; count: number }>;
    kinds: Array<{ kind: string; count: number }>;
  };
}> {
  const [listings, statusGroups, routes, dispositionGroups, kindGroups] = await Promise.all([
    prisma.listing.findMany({
      where: { importBatchId: batchId },
      select: { isActive: true, photos: true },
    }),
    prisma.listing.groupBy({
      by: ['verificationStatus'],
      where: { importBatchId: batchId },
      _count: { _all: true },
      orderBy: { verificationStatus: 'asc' },
    }),
    prisma.legacyRoute.count({ where: { importBatchId: batchId } }),
    prisma.legacyRoute.groupBy({
      by: ['disposition'],
      where: { importBatchId: batchId },
      _count: { _all: true },
      orderBy: { disposition: 'asc' },
    }),
    prisma.legacyRoute.groupBy({
      by: ['kind'],
      where: { importBatchId: batchId },
      _count: { _all: true },
      orderBy: { kind: 'asc' },
    }),
  ]);
  return {
    batchId,
    listings: {
      total: listings.length,
      active: listings.filter(({ isActive }) => isActive).length,
      inactive: listings.filter(({ isActive }) => !isActive).length,
      photos: listings.reduce((total, listing) => total + listing.photos.length, 0),
      verificationStatuses: statusGroups.map((group) => ({
        verificationStatus: group.verificationStatus,
        count: group._count._all,
      })),
    },
    routes: {
      total: routes,
      dispositions: dispositionGroups.map((group) => ({
        disposition: group.disposition,
        count: group._count._all,
      })),
      kinds: kindGroups.map((group) => ({ kind: group.kind, count: group._count._all })),
    },
  };
}

export async function disableImportBatch(prisma: PrismaClient, batchId: string): Promise<{
  batchId: string;
  listingsDisabled: number;
  routesPending: number;
}> {
  return prisma.$transaction(async (tx) => {
    const listings = await tx.listing.updateMany({
      where: { importBatchId: batchId },
      data: { isActive: false },
    });
    const routes = await tx.legacyRoute.updateMany({
      where: { importBatchId: batchId },
      data: { disposition: 'PENDING' },
    });
    return {
      batchId,
      listingsDisabled: listings.count,
      routesPending: routes.count,
    };
  });
}
