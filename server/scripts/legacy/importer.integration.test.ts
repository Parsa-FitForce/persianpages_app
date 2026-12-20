import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import test from 'node:test';
import { canReadListing } from '../../src/utils/listingVisibility.js';
import { isSeoEligibleListing } from '../../src/utils/seo.js';
import { extractLegacyData } from './extract.js';
import {
  LocalLegacyImageStore,
  applyImportPlan,
  buildImportPlan,
  disableImportBatch,
  reportImportBatch,
  summarizeImportPlan,
} from './importer.js';
import {
  applyReviewStage,
  buildReviewStagePlan,
  summarizeReviewStagePlan,
} from './review-stage.js';
import {
  applyReviewActivation,
  buildReviewActivationPlan,
  summarizeReviewActivationPlan,
} from './review-activate.js';
import {
  applyPreviewPublish,
  buildPreviewPublishPlan,
  summarizePreviewPublishPlan,
} from './preview-publish.js';
import {
  applyReviewPromotion,
  buildReviewPromotionPlan,
  summarizeReviewPromotionPlan,
} from './review-promote.js';
import type { LegacyReviewPacket } from './review.js';

const fixtureDirectory = path.resolve(process.cwd(), 'scripts/legacy/fixtures');
const batchId = 'synthetic-import-integration';
const blockerId = 'legacy-import-test-slug-blocker';
const activationDuplicateId = 'legacy-activation-test-duplicate';

function assertDisposableDatabase(): void {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error('DATABASE_URL is required for the importer integration test');
  const url = new URL(value);
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
    throw new Error('Importer integration tests require a localhost database');
  }
  const database = url.pathname.replace(/^\//, '');
  if (!['persianpages_ci', 'persianpages_import_test'].includes(database)) {
    throw new Error('Importer integration tests require an allowlisted disposable database');
  }
}

test('diaspora importer is staged, idempotent, protected, and reversible', {
  skip: process.env.LEGACY_IMPORT_INTEGRATION_TEST_DATABASE !== '1',
  timeout: 120_000,
}, async () => {
  assertDisposableDatabase();
  const temp = await mkdtemp(path.join(os.tmpdir(), 'persianpages-import-test-'));
  const prisma = new PrismaClient();
  let createdCategoryId: string | null = null;
  try {
    await prisma.legacyRoute.deleteMany({ where: { importBatchId: batchId } });
    await prisma.listing.deleteMany({ where: { importBatchId: batchId } });
    await prisma.listing.deleteMany({ where: { id: blockerId } });
    await prisma.listing.deleteMany({ where: { id: activationDuplicateId } });

    const existingCategory = await prisma.category.findUnique({ where: { slug: 'restaurant' } });
    const category = existingCategory || await prisma.category.create({
      data: {
        name: 'Importer Test Restaurant',
        nameFa: 'رستوران آزمایشی',
        icon: 'test',
        slug: 'restaurant',
      },
    });
    if (!existingCategory) createdCategoryId = category.id;

    const extractionRoot = path.join(temp, 'extraction');
    const imageDirectory = path.join(extractionRoot, 'images');
    const extraction = await extractLegacyData({
      dumpPath: path.join(fixtureDirectory, 'synthetic.sql.fixture'),
      sitemapPath: path.join(fixtureDirectory, 'synthetic-sitemap.xml'),
      manifestPath: path.join(extractionRoot, 'manifest.json'),
      reportPath: path.join(extractionRoot, 'report.json'),
      imageDirectory,
      batchId,
      strictExpectedCounts: false,
    });
    assert.equal(extraction.manifest.listings.length, 2);
    assert.equal(extraction.manifest.listings.some(({ country }) => country.code === 'IR'), false);

    const blockedSlug = extraction.manifest.listings[0].slugCandidate;
    const blocker = await prisma.listing.create({
      data: {
        id: blockerId,
        slug: blockedSlug,
        title: 'Synthetic slug blocker',
        description: 'Synthetic integration fixture',
        address: 'Synthetic address',
        city: 'Synthetic city',
        country: 'Synthetic country',
        photos: [],
        source: 'test',
        categoryId: category.id,
      },
    });

    const uploadRoot = path.join(temp, 'uploads');
    const imageStore = new LocalLegacyImageStore(uploadRoot);
    const initialPlan = await buildImportPlan({
      prisma,
      manifest: extraction.manifest,
      manifestSha256: extraction.manifestSha256,
      imageDirectory,
      imageStore,
      strictExpectedCounts: false,
    });
    const dryRun = summarizeImportPlan(initialPlan, 'dry-run', false);
    assert.deepEqual(dryRun.listings, {
      total: 2,
      create: 2,
      update: 0,
      unchanged: 0,
      protected: 0,
    });
    assert.deepEqual(dryRun.routes, {
      total: 4,
      create: 4,
      update: 0,
      unchanged: 0,
      protected: 0,
      listing: 2,
      alias: 1,
      country: 1,
    });
    assert.deepEqual(dryRun.images, { total: 1, upload: 1, existing: 0 });
    assert.equal(await prisma.listing.count({ where: { importBatchId: batchId } }), 0);
    assert.match(initialPlan.listings[0].slug, /-legacy-101$/);

    const firstApply = await applyImportPlan({
      prisma,
      plan: initialPlan,
      manifest: extraction.manifest,
      imageDirectory,
      imageStore,
      mode: 'apply',
      strictExpectedCounts: false,
    });
    assert.equal(firstApply.before.listings.create, 2);
    assert.equal(firstApply.before.routes.create, 4);
    assert.equal(firstApply.before.images.upload, 1);
    assert.equal(firstApply.after.listings.unchanged, 2);
    assert.equal(firstApply.after.routes.unchanged, 4);
    assert.equal(firstApply.after.images.existing, 1);
    assert.deepEqual(firstApply.listingOutcomes, [
      { legacyRecordId: 101, outcome: 'create' },
      { legacyRecordId: 103, outcome: 'create' },
    ]);

    const imported = await prisma.listing.findMany({
      where: { importBatchId: batchId },
      orderBy: { legacyRecordId: 'asc' },
    });
    assert.equal(imported.length, 2);
    imported.forEach((listing) => {
      assert.equal(listing.isActive, false);
      assert.equal(listing.isClaimed, false);
      assert.equal(listing.phoneVerified, false);
      assert.equal(listing.verificationStatus, 'UNVERIFIED');
      assert.equal(listing.userId, null);
      assert.equal(listing.source, 'legacy');
      assert.equal(canReadListing(listing), false);
    });
    assert.equal(canReadListing({ isActive: true, userId: null }), true);
    assert.equal(canReadListing({ isActive: false, userId: 'owner' }, 'owner'), true);
    assert.deepEqual(imported.map(({ legacyRecordId }) => legacyRecordId), [101, 103]);
    assert.equal(imported.some(({ legacyRecordId }) => legacyRecordId === 104), false);
    assert.equal(imported.reduce((total, listing) => total + listing.photos.length, 0), 1);
    const image = extraction.manifest.listings[0].images[0];
    await access(path.join(uploadRoot, 'legacy', '101', `${image.sha256}.webp`));

    const routes = await prisma.legacyRoute.findMany({
      where: { importBatchId: batchId },
      orderBy: { key: 'asc' },
    });
    assert.equal(routes.length, 4);
    assert.deepEqual(
      routes.reduce<Record<string, number>>((counts, route) => {
        counts[route.kind] = (counts[route.kind] || 0) + 1;
        return counts;
      }, {}),
      { alias: 1, country: 1, listing: 2 },
    );
    assert.equal(routes.every(({ disposition }) => disposition === 'PENDING'), true);
    assert.equal((await prisma.listing.findUniqueOrThrow({ where: { id: blocker.id } })).title, blocker.title);

    const timestampsBeforeRerun = {
      listings: imported.map(({ id, updatedAt }) => [id, updatedAt.toISOString()]),
      routes: routes.map(({ id, updatedAt }) => [id, updatedAt.toISOString()]),
    };
    const rerunPlan = await buildImportPlan({
      prisma,
      manifest: extraction.manifest,
      manifestSha256: extraction.manifestSha256,
      imageDirectory,
      imageStore,
      strictExpectedCounts: false,
    });
    assert.equal(rerunPlan.listings.every(({ action }) => action === 'unchanged'), true);
    assert.equal(rerunPlan.routes.every(({ action }) => action === 'unchanged'), true);
    assert.equal(rerunPlan.imageActions.every(({ action }) => action === 'existing'), true);
    const secondApply = await applyImportPlan({
      prisma,
      plan: rerunPlan,
      manifest: extraction.manifest,
      imageDirectory,
      imageStore,
      mode: 'resume',
      strictExpectedCounts: false,
    });
    assert.equal(secondApply.before.listings.unchanged, 2);
    assert.equal(secondApply.before.routes.unchanged, 4);
    assert.equal(secondApply.before.images.existing, 1);
    assert.deepEqual(
      (await prisma.listing.findMany({
        where: { importBatchId: batchId },
        orderBy: { legacyRecordId: 'asc' },
      })).map(({ id, updatedAt }) => [id, updatedAt.toISOString()]),
      timestampsBeforeRerun.listings,
    );
    assert.deepEqual(
      (await prisma.legacyRoute.findMany({
        where: { importBatchId: batchId },
        orderBy: { key: 'asc' },
      })).map(({ id, updatedAt }) => [id, updatedAt.toISOString()]),
      timestampsBeforeRerun.routes,
    );

    const reviewedAt = new Date();
    const reviewSha256 = 'f'.repeat(64);
    const readySource = extraction.manifest.listings[0];
    const review: LegacyReviewPacket = {
      schemaVersion: 1,
      batchId,
      manifestSha256: extraction.manifestSha256,
      reviewedAt: reviewedAt.toISOString(),
      records: [
        {
          legacyRecordId: readySource.legacyRecordId,
          disposition: 'READY_FOR_QA',
          reason: 'Two current sources support this corrected synthetic QA-stage record.',
          evidence: [
            {
              url: 'https://business.example/current',
              checkedAt: reviewedAt.toISOString(),
              sourceType: 'official',
              supports: ['identity', 'status', 'address', 'phone', 'services', 'website'],
            },
            {
              url: 'https://directory.example/current',
              checkedAt: reviewedAt.toISOString(),
              sourceType: 'directory',
              supports: ['identity', 'language'],
            },
          ],
          proposed: {
            title: 'رستوران نمونه بازبینی‌شده',
            titleEn: 'Reviewed Example Restaurant',
            description: 'این توضیح بازبینی‌شده اطلاعات روشن و دقیق درباره خدمات رستوران نمونه را برای کاربران فارسی‌زبان ارائه می‌کند. متن آزمایشی نوع خدمات، موقعیت فعالیت، راه تماس و ارتباط با مشتری را بدون ادعای تأییدنشده توضیح می‌دهد. اطلاعات از دو منبع مستقل تازه گردآوری شده و فقط برای مرحله کنترل کیفیت در رکورد غیرفعال ذخیره می‌شود. این صفحه تا زمان بررسی نهایی، تأیید مالک و تصمیم جداگانه انتشار در دسترس عموم یا موتورهای جست‌وجو قرار نمی‌گیرد.',
            phone: '+14165550101',
            website: 'https://reviewed.example',
            address: '101 Review Street, Toronto, ON A1A 1A1',
            cityNameEn: readySource.city.nameEn,
            cityNameFa: readySource.city.nameFa,
            countryCode: readySource.country.code,
            categorySlug: readySource.primaryCategory.modernCategorySlug,
            approvedImageSha256: readySource.images.map(({ sha256 }) => sha256),
            contentVerifiedAt: reviewedAt.toISOString(),
          },
        },
        {
          legacyRecordId: extraction.manifest.listings[1].legacyRecordId,
          disposition: 'HOLD',
          reason: 'The synthetic secondary record intentionally lacks enough evidence for QA staging.',
          evidence: [{
            url: 'https://archive.example/secondary',
            checkedAt: reviewedAt.toISOString(),
            sourceType: 'archive',
            supports: ['identity'],
          }],
        },
      ],
    };
    const stageOptions = {
      prisma,
      manifest: extraction.manifest,
      manifestSha256: extraction.manifestSha256,
      review,
      reviewSha256,
      expectedRecordCount: 2,
      now: reviewedAt,
      strictExpectedCounts: false,
    };
    const stagePlan = await buildReviewStagePlan(stageOptions);
    assert.equal(stagePlan.safeToApply, true);
    assert.deepEqual(summarizeReviewStagePlan(stagePlan, 'dry-run', false).candidates, {
      total: 1,
      update: 1,
      unchanged: 0,
      protected: 0,
    });
    assert.equal(stagePlan.safety.listingsUnverified, 2);
    assert.equal(stagePlan.safety.listingsPendingReview, 0);
    assert.equal(stagePlan.safety.routesPending, 4);

    const stageApply = await applyReviewStage({ ...stageOptions, mode: 'apply' });
    assert.equal(stageApply.updatesApplied, 1);
    assert.equal(stageApply.after.candidates.unchanged, 1);
    assert.equal(stageApply.after.safety.listingsUnverified, 1);
    assert.equal(stageApply.after.safety.listingsPendingReview, 1);
    assert.equal(stageApply.after.safety.routesPending, 4);
    const staged = await prisma.listing.findUniqueOrThrow({
      where: {
        legacySource_legacyRecordId: {
          legacySource: readySource.legacySource,
          legacyRecordId: readySource.legacyRecordId,
        },
      },
    });
    assert.equal(staged.title, review.records[0].proposed!.title);
    assert.equal(staged.address, review.records[0].proposed!.address);
    assert.equal(staged.isActive, false);
    assert.equal(staged.isClaimed, false);
    assert.equal(staged.phoneVerified, false);
    assert.equal(staged.userId, null);
    assert.equal(staged.verificationStatus, 'PENDING');
    assert.equal(staged.verificationMethod, `legacy-review:${reviewSha256}`);
    assert.equal(staged.lastVerifiedAt, null);
    assert.equal(canReadListing(staged), false);
    assert.deepEqual(staged.photos, imported[0].photos);

    const stagedUpdatedAt = staged.updatedAt.toISOString();
    const stageResume = await applyReviewStage({ ...stageOptions, mode: 'resume' });
    assert.equal(stageResume.updatesApplied, 0);
    assert.equal(stageResume.before.candidates.unchanged, 1);
    assert.equal(
      (await prisma.listing.findUniqueOrThrow({ where: { id: staged.id } })).updatedAt.toISOString(),
      stagedUpdatedAt,
    );

    await prisma.listing.update({
      where: { id: staged.id },
      data: { title: 'Unsafe post-review mutation' },
    });
    const mutatedActivationPlan = await buildReviewActivationPlan(stageOptions);
    assert.equal(mutatedActivationPlan.safeToApply, false);
    assert.equal(mutatedActivationPlan.candidates[0].action, 'protected');
    await prisma.listing.update({
      where: { id: staged.id },
      data: { title: review.records[0].proposed!.title },
    });

    await prisma.listing.create({
      data: {
        id: activationDuplicateId,
        slug: activationDuplicateId,
        title: 'Synthetic active duplicate',
        description: 'Synthetic active duplicate used only to prove activation conflict handling.',
        address: staged.address,
        city: staged.city,
        country: staged.country,
        photos: [],
        source: 'test',
        isActive: true,
        isClaimed: false,
        categoryId: staged.categoryId,
      },
    });
    const duplicateActivationPlan = await buildReviewActivationPlan(stageOptions);
    assert.equal(duplicateActivationPlan.safeToApply, false);
    assert.equal(duplicateActivationPlan.safety.duplicateConflicts, 1);
    assert.equal(duplicateActivationPlan.candidates[0].action, 'protected');
    await prisma.listing.delete({ where: { id: activationDuplicateId } });

    const activationPlan = await buildReviewActivationPlan(stageOptions);
    assert.equal(activationPlan.safeToApply, true);
    assert.deepEqual(
      summarizeReviewActivationPlan(activationPlan, 'dry-run', false).candidates,
      {
        total: 1,
        activate: 1,
        unchanged: 0,
        protected: 0,
      },
    );
    assert.equal(activationPlan.safety.readySeoEligible, 1);
    assert.equal(activationPlan.safety.nonReadyUntouched, 1);
    assert.equal(activationPlan.safety.readyRoutes >= 1, true);

    const activationApply = await applyReviewActivation({ ...stageOptions, mode: 'apply' });
    assert.equal(activationApply.listingsActivated, 1);
    assert.equal(activationApply.routesRedirected, activationPlan.safety.readyRoutes);
    assert.equal(activationApply.after.candidates.unchanged, 1);
    assert.equal(activationApply.after.routes.protected, 0);
    const activated = await prisma.listing.findUniqueOrThrow({ where: { id: staged.id } });
    assert.equal(activated.isActive, true);
    assert.equal(activated.isClaimed, false);
    assert.equal(activated.phoneVerified, false);
    assert.equal(activated.userId, null);
    assert.equal(activated.verificationStatus, 'VERIFIED');
    assert.equal(activated.verificationMethod, `legacy-review:${reviewSha256}`);
    assert.equal(activated.lastVerifiedAt?.toISOString(), reviewedAt.toISOString());
    assert.equal(canReadListing(activated), true);
    assert.equal(isSeoEligibleListing(activated), true);
    const activatedRoutes = await prisma.legacyRoute.findMany({
      where: { importBatchId: batchId, targetListingId: activated.id },
      orderBy: { key: 'asc' },
    });
    assert.equal(activatedRoutes.length, activationPlan.safety.readyRoutes);
    assert.equal(activatedRoutes.every(({ disposition }) => disposition === 'REDIRECT'), true);

    const activatedUpdatedAt = activated.updatedAt.toISOString();
    const activationResume = await applyReviewActivation({ ...stageOptions, mode: 'resume' });
    assert.equal(activationResume.listingsActivated, 0);
    assert.equal(activationResume.routesRedirected, 0);
    assert.equal(activationResume.before.candidates.unchanged, 1);
    assert.equal(
      (await prisma.listing.findUniqueOrThrow({ where: { id: activated.id } })).updatedAt.toISOString(),
      activatedUpdatedAt,
    );

    const heldBeforePreview = await prisma.listing.findFirstOrThrow({
      where: {
        importBatchId: batchId,
        verificationStatus: 'UNVERIFIED',
      },
    });
    await prisma.listing.update({
      where: { id: heldBeforePreview.id },
      data: { placeId: 'synthetic-preview-place' },
    });
    await prisma.listing.create({
      data: {
        id: activationDuplicateId,
        slug: `${activationDuplicateId}-preview`,
        title: 'Synthetic active preview duplicate',
        description: 'Synthetic external duplicate used only to prove preview exclusion handling.',
        address: heldBeforePreview.address,
        city: heldBeforePreview.city,
        country: heldBeforePreview.country,
        placeId: 'synthetic-preview-place',
        photos: [],
        source: 'test',
        isActive: true,
        isClaimed: false,
        categoryId: heldBeforePreview.categoryId,
      },
    });
    const duplicatePreviewPlan = await buildPreviewPublishPlan(stageOptions);
    assert.equal(duplicatePreviewPlan.safeToApply, true);
    assert.equal(duplicatePreviewPlan.safety.duplicateExclusions, 1);
    assert.equal(duplicatePreviewPlan.listings.filter(({ action }) => action === 'excluded').length, 1);
    await prisma.listing.delete({ where: { id: activationDuplicateId } });
    await prisma.listing.update({
      where: { id: heldBeforePreview.id },
      data: { placeId: null },
    });

    const previewPlan = await buildPreviewPublishPlan(stageOptions);
    assert.equal(previewPlan.safeToApply, true);
    assert.deepEqual(
      summarizePreviewPublishPlan(previewPlan, 'dry-run', false).listings,
      {
        total: 2,
        publish: 1,
        unchanged: 1,
        excluded: 0,
        protected: 0,
      },
    );
    assert.equal(previewPlan.safety.seoEligibleBefore, 1);
    assert.equal(previewPlan.safety.seoEligibleAfter, 1);
    assert.equal(previewPlan.safety.newlySeoEligible, 0);
    const previewApply = await applyPreviewPublish({ ...stageOptions, mode: 'apply' });
    assert.equal(previewApply.listingsPublished, 1);
    assert.equal(previewApply.after.listings.unchanged, 2);
    assert.equal(previewApply.after.safety.listingsActiveAfter, 2);
    assert.equal(previewApply.after.safety.listingsUnverifiedActiveAfter, 1);
    assert.equal(previewApply.after.safety.newlySeoEligible, 0);
    const previewListings = await prisma.listing.findMany({
      where: { importBatchId: batchId },
      orderBy: { legacyRecordId: 'asc' },
    });
    assert.equal(previewListings.every(({ isActive }) => isActive), true);
    assert.equal(
      isSeoEligibleListing(previewListings.find(({ verificationStatus }) => (
        verificationStatus === 'UNVERIFIED'
      ))!),
      false,
    );
    const previewResume = await applyPreviewPublish({ ...stageOptions, mode: 'resume' });
    assert.equal(previewResume.listingsPublished, 0);
    assert.equal(previewResume.routesRedirected, 0);

    const previewSecond = previewListings.find(({ verificationStatus }) => (
      verificationStatus === 'UNVERIFIED'
    ))!;
    const previewSecondSource = extraction.manifest.listings.find(({ legacyRecordId }) => (
      legacyRecordId === previewSecond.legacyRecordId
    ))!;
    const previewSecondRoutes = await prisma.legacyRoute.findMany({
      where: { importBatchId: batchId, targetListingId: previewSecond.id },
      orderBy: { key: 'asc' },
    });
    const promotionReviewedAt = reviewedAt;
    const promotionReviewSha256 = 'e'.repeat(64);
    const promotionReview: LegacyReviewPacket = {
      schemaVersion: 1,
      batchId,
      manifestSha256: extraction.manifestSha256,
      reviewedAt: promotionReviewedAt.toISOString(),
      records: [
        {
          legacyRecordId: readySource.legacyRecordId,
          disposition: 'HOLD',
          reason: 'The already reviewed synthetic canonical record is included without another mutation.',
          evidence: [{
            url: 'https://archive.example/existing-canonical',
            checkedAt: promotionReviewedAt.toISOString(),
            sourceType: 'archive',
            supports: ['identity'],
          }],
        },
        {
          legacyRecordId: previewSecondSource.legacyRecordId,
          disposition: 'READY_FOR_QA',
          reason: 'Two current sources support direct promotion of this active synthetic preview.',
          evidence: [
            {
              url: 'https://second.example/current',
              checkedAt: promotionReviewedAt.toISOString(),
              sourceType: 'official',
              supports: ['identity', 'status', 'address', 'phone', 'services', 'website'],
            },
            {
              url: 'https://directory.example/second-current',
              checkedAt: promotionReviewedAt.toISOString(),
              sourceType: 'directory',
              supports: ['identity', 'language'],
            },
          ],
          proposed: {
            title: 'کافه نمونه دوم بازبینی‌شده',
            titleEn: 'Second Reviewed Example Cafe',
            description: 'این صفحه آزمایشی اطلاعات دقیق و تازه کافه نمونه دوم را برای کاربران فارسی‌زبان ارائه می‌کند. توضیحات شامل نوع خدمات، نشانی فعلی، شماره تماس و شیوه ارتباط با مجموعه است و از ادعاهای نامشخص یا تبلیغاتی پرهیز می‌کند. دو منبع مستقل هویت، فعالیت، خدمات و ارتباط این کسب‌وکار با جامعه فارسی‌زبان را تأیید کرده‌اند. این متن برای آزمون مسیر ارتقای مستقیم یک پیش‌نمایش فعال تهیه شده است تا فقط رکورد بررسی‌شده به وضعیت قابل نمایه‌سازی برسد و سایر رکوردهای دسته بدون تغییر باقی بمانند.',
            phone: '+14165550103',
            website: 'https://second.example/',
            address: '103 Promotion Street, Toronto, ON A1A 1A3',
            cityNameEn: previewSecondSource.city.nameEn,
            cityNameFa: previewSecondSource.city.nameFa,
            countryCode: previewSecondSource.country.code,
            categorySlug: previewSecondSource.primaryCategory.modernCategorySlug,
            approvedImageSha256: previewSecondSource.images.map(({ sha256 }) => sha256),
            contentVerifiedAt: promotionReviewedAt.toISOString(),
          },
        },
      ],
    };
    const promotionOptions = {
      prisma,
      manifest: extraction.manifest,
      manifestSha256: extraction.manifestSha256,
      review: promotionReview,
      reviewSha256: promotionReviewSha256,
      expectedRecordCount: 2,
      now: promotionReviewedAt,
      strictExpectedCounts: false,
    };

    await prisma.listing.update({
      where: { id: activated.id },
      data: {
        isActive: false,
        verificationStatus: 'RETIRED',
        verificationMethod: 'legacy-retirement:synthetic-source-record',
        lastVerifiedAt: null,
      },
    });
    for (const route of activatedRoutes) {
      await prisma.legacyRoute.update({
        where: { id: route.id },
        data: { disposition: 'GONE', targetPath: null },
      });
    }
    const managedRetirementPlan = await buildReviewPromotionPlan(promotionOptions);
    assert.equal(
      managedRetirementPlan.safeToApply,
      true,
      JSON.stringify(summarizeReviewPromotionPlan(managedRetirementPlan, 'dry-run', false)),
    );
    assert.equal(managedRetirementPlan.safety.routesGoneAfter, activatedRoutes.length);
    assert.equal(managedRetirementPlan.routes.every(({ action }) => action === 'unchanged'), true);
    await prisma.listing.update({
      where: { id: activated.id },
      data: {
        isActive: activated.isActive,
        verificationStatus: activated.verificationStatus,
        verificationMethod: activated.verificationMethod,
        lastVerifiedAt: activated.lastVerifiedAt,
      },
    });
    for (const route of activatedRoutes) {
      await prisma.legacyRoute.update({
        where: { id: route.id },
        data: {
          disposition: route.disposition,
          targetPath: route.targetPath,
        },
      });
    }

    const promotionPlan = await buildReviewPromotionPlan(promotionOptions);
    assert.equal(
      promotionPlan.safeToApply,
      true,
      JSON.stringify(summarizeReviewPromotionPlan(promotionPlan, 'dry-run', false)),
    );
    assert.deepEqual(
      summarizeReviewPromotionPlan(promotionPlan, 'dry-run', false).listings,
      {
        total: 2,
        promote: 1,
        'retire-duplicate': 0,
        unchanged: 1,
        protected: 0,
      },
    );
    assert.equal(promotionPlan.safety.readySeoEligible, 1);
    assert.equal(promotionPlan.safety.unexpectedNewSeoEligible, 0);

    await prisma.listing.create({
      data: {
        id: activationDuplicateId,
        slug: `${activationDuplicateId}-promotion`,
        title: 'Synthetic external promotion duplicate',
        description: 'Synthetic active identity used only to prove promotion conflict handling.',
        address: promotionReview.records[1].proposed!.address,
        city: promotionReview.records[1].proposed!.cityNameFa,
        country: previewSecond.country,
        photos: [],
        source: 'test',
        isActive: true,
        isClaimed: false,
        categoryId: previewSecond.categoryId,
      },
    });
    const conflictedPromotionPlan = await buildReviewPromotionPlan(promotionOptions);
    assert.equal(conflictedPromotionPlan.safeToApply, false);
    assert.equal(conflictedPromotionPlan.safety.duplicateConflicts, 1);
    assert.equal(
      conflictedPromotionPlan.listings.find(({ listingId }) => (
        listingId === previewSecond.id
      ))?.action,
      'protected',
    );
    await prisma.listing.delete({ where: { id: activationDuplicateId } });

    const promotionApply = await applyReviewPromotion({ ...promotionOptions, mode: 'apply' });
    assert.equal(promotionApply.listingsPromoted, 1);
    assert.equal(promotionApply.duplicatesRetired, 0);
    assert.equal(promotionApply.routesRetargeted, 0);
    const promotedSecond = await prisma.listing.findUniqueOrThrow({
      where: { id: previewSecond.id },
    });
    assert.equal(promotedSecond.isActive, true);
    assert.equal(promotedSecond.verificationStatus, 'VERIFIED');
    assert.equal(promotedSecond.verificationMethod, `legacy-review:${promotionReviewSha256}`);
    assert.equal(isSeoEligibleListing(promotedSecond), true);
    const promotionResume = await applyReviewPromotion({ ...promotionOptions, mode: 'resume' });
    assert.equal(promotionResume.listingsPromoted, 0);
    assert.equal(promotionResume.duplicatesRetired, 0);
    assert.equal(promotionResume.routesRetargeted, 0);

    await prisma.listing.update({
      where: { id: previewSecond.id },
      data: {
        title: previewSecond.title,
        titleEn: previewSecond.titleEn,
        description: previewSecond.description,
        phone: previewSecond.phone,
        address: previewSecond.address,
        city: previewSecond.city,
        country: previewSecond.country,
        latitude: previewSecond.latitude,
        longitude: previewSecond.longitude,
        placeId: previewSecond.placeId,
        website: previewSecond.website,
        photos: previewSecond.photos,
        isActive: true,
        verificationStatus: 'UNVERIFIED',
        verificationMethod: null,
        lastVerifiedAt: null,
        contentUpdatedAt: previewSecond.contentUpdatedAt,
        categoryId: previewSecond.categoryId,
      },
    });

    const duplicateReviewedAt = reviewedAt;
    const duplicateReviewSha256 = 'd'.repeat(64);
    const duplicateReview: LegacyReviewPacket = {
      schemaVersion: 1,
      batchId,
      manifestSha256: extraction.manifestSha256,
      reviewedAt: duplicateReviewedAt.toISOString(),
      records: [
        {
          legacyRecordId: readySource.legacyRecordId,
          disposition: 'HOLD',
          reason: 'The active synthetic canonical record remains unchanged as the duplicate target.',
          evidence: [{
            url: 'https://archive.example/duplicate-canonical',
            checkedAt: duplicateReviewedAt.toISOString(),
            sourceType: 'archive',
            supports: ['identity'],
          }],
        },
        {
          legacyRecordId: previewSecondSource.legacyRecordId,
          disposition: 'DUPLICATE',
          duplicateOfLegacyRecordId: readySource.legacyRecordId,
          reason: 'The second synthetic record represents the same identity as the canonical record.',
          evidence: [{
            url: 'https://directory.example/duplicate-pair',
            checkedAt: duplicateReviewedAt.toISOString(),
            sourceType: 'directory',
            supports: ['identity', 'duplicate'],
          }],
        },
      ],
    };
    const duplicateOptions = {
      ...promotionOptions,
      review: duplicateReview,
      reviewSha256: duplicateReviewSha256,
      now: duplicateReviewedAt,
    };
    const duplicatePlan = await buildReviewPromotionPlan(duplicateOptions);
    assert.equal(duplicatePlan.safeToApply, true);
    assert.equal(duplicatePlan.listings.filter(({ action }) => action === 'retire-duplicate').length, 1);
    assert.equal(duplicatePlan.routes.filter(({ action }) => action === 'retarget').length, previewSecondRoutes.length);
    const duplicateApply = await applyReviewPromotion({ ...duplicateOptions, mode: 'apply' });
    assert.equal(duplicateApply.listingsPromoted, 0);
    assert.equal(duplicateApply.duplicatesRetired, 1);
    assert.equal(duplicateApply.routesRetargeted, previewSecondRoutes.length);
    const retiredSecond = await prisma.listing.findUniqueOrThrow({
      where: { id: previewSecond.id },
    });
    assert.equal(retiredSecond.isActive, false);
    assert.equal(retiredSecond.verificationStatus, 'RETIRED');
    assert.equal(retiredSecond.verificationMethod, `legacy-review:${duplicateReviewSha256}`);
    const retargetedRoutes = await prisma.legacyRoute.findMany({
      where: { id: { in: previewSecondRoutes.map(({ id }) => id) } },
    });
    assert.equal(retargetedRoutes.every(({ targetListingId, disposition }) => (
      targetListingId === activated.id && disposition === 'REDIRECT'
    )), true);
    const duplicateResume = await applyReviewPromotion({ ...duplicateOptions, mode: 'resume' });
    assert.equal(duplicateResume.duplicatesRetired, 0);
    assert.equal(duplicateResume.routesRetargeted, 0);

    await prisma.listing.update({
      where: { id: previewSecond.id },
      data: {
        title: previewSecond.title,
        titleEn: previewSecond.titleEn,
        description: previewSecond.description,
        phone: previewSecond.phone,
        address: previewSecond.address,
        city: previewSecond.city,
        country: previewSecond.country,
        latitude: previewSecond.latitude,
        longitude: previewSecond.longitude,
        placeId: previewSecond.placeId,
        website: previewSecond.website,
        photos: previewSecond.photos,
        isActive: true,
        verificationStatus: 'UNVERIFIED',
        verificationMethod: null,
        lastVerifiedAt: null,
        contentUpdatedAt: previewSecond.contentUpdatedAt,
        categoryId: previewSecond.categoryId,
      },
    });
    for (const route of previewSecondRoutes) {
      await prisma.legacyRoute.update({
        where: { id: route.id },
        data: {
          targetListingId: route.targetListingId,
          targetPath: route.targetPath,
          disposition: route.disposition,
        },
      });
    }

    const countryRoute = routes.find(({ kind }) => kind === 'country')!;
    await prisma.legacyRoute.update({
      where: { id: countryRoute.id },
      data: { targetPath: '/browse/not-the-reviewed-country' },
    });
    const malformedRoutePlan = await buildReviewActivationPlan(stageOptions);
    assert.equal(malformedRoutePlan.safeToApply, false);
    assert.equal(malformedRoutePlan.safety.routesUnsafe, 2);
    await prisma.legacyRoute.update({
      where: { id: countryRoute.id },
      data: { targetPath: countryRoute.targetPath },
    });

    const blockedStagePlan = await buildReviewStagePlan(stageOptions);
    assert.equal(blockedStagePlan.safeToApply, false);
    assert.equal(blockedStagePlan.candidates[0].action, 'protected');
    assert.equal(blockedStagePlan.safety.routesUnsafe > 0, true);
    await assert.rejects(
      applyReviewStage({ ...stageOptions, mode: 'resume' }),
      /protected or unsafe production state/,
    );
    const protectedPlan = await buildImportPlan({
      prisma,
      manifest: extraction.manifest,
      manifestSha256: extraction.manifestSha256,
      imageDirectory,
      imageStore,
      strictExpectedCounts: false,
    });
    assert.equal(protectedPlan.listings.some(({ action }) => action === 'protected'), true);
    assert.equal(protectedPlan.routes.some(({ action }) => action === 'protected'), true);
    await assert.rejects(
      applyImportPlan({
        prisma,
        plan: protectedPlan,
        manifest: extraction.manifest,
        imageDirectory,
        imageStore,
        mode: 'resume',
        strictExpectedCounts: false,
      }),
      /protected state/,
    );

    const beforeDisable = await reportImportBatch(prisma, batchId);
    assert.equal(beforeDisable.listings.active, 2);
    assert.deepEqual(beforeDisable.routes.dispositions, [
      { disposition: 'PENDING', count: 1 },
      { disposition: 'REDIRECT', count: 3 },
    ]);
    const disabled = await disableImportBatch(prisma, batchId);
    assert.deepEqual(disabled, { batchId, listingsDisabled: 2, routesPending: 4 });
    const afterDisable = await reportImportBatch(prisma, batchId);
    assert.equal(afterDisable.listings.active, 0);
    assert.deepEqual(afterDisable.routes.dispositions, [
      { disposition: 'PENDING', count: 4 },
    ]);
  } finally {
    await prisma.legacyRoute.deleteMany({ where: { importBatchId: batchId } });
    await prisma.listing.deleteMany({ where: { importBatchId: batchId } });
    await prisma.listing.deleteMany({ where: { id: blockerId } });
    await prisma.listing.deleteMany({ where: { id: activationDuplicateId } });
    if (createdCategoryId) {
      await prisma.category.deleteMany({ where: { id: createdCategoryId } });
    }
    await prisma.$disconnect();
    await rm(temp, { recursive: true, force: true });
  }
});
