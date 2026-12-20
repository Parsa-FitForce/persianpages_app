import assert from 'node:assert/strict';
import test from 'node:test';
import { validateReviewPacket, type LegacyReviewPacket } from './review.js';
import type { LegacyListingManifestRecord, LegacyManifest } from './types.js';

const now = new Date('2026-12-19T20:00:00.000Z');
const manifestSha256 = 'a'.repeat(64);

function listing(legacyRecordId: number): LegacyListingManifestRecord {
  return {
    legacySource: 'persianpages.com',
    legacyRecordId,
    status: 'approved',
    title: `Legacy ${legacyRecordId}`,
    titleFa: null,
    titleEn: `Legacy ${legacyRecordId}`,
    description: null,
    descriptionEn: null,
    phone: null,
    phoneExtension: null,
    alternatePhone: null,
    alternatePhoneExtension: null,
    website: null,
    address: null,
    unit: null,
    postalCode: null,
    country: { code: 'CA', slug: 'ca', nameEn: 'Canada', nameFa: 'کانادا' },
    city: {
      countryCode: 'CA',
      nameEn: 'Toronto',
      nameFa: 'تورنتو',
      parentNameEn: null,
      parentNameFa: null,
      slug: 'toronto',
    },
    latitude: null,
    longitude: null,
    primaryCategory: {
      legacyId: 16,
      nameEn: 'Accounting',
      nameFa: 'حسابداری',
      modernCategorySlug: 'financial',
    },
    additionalCategories: [],
    legacyAlias: null,
    legacyAddedAt: null,
    legacyUpdatedAt: null,
    contentUpdatedAt: null,
    slugCandidate: `legacy-${legacyRecordId}`,
    images: [{
      role: 'logo',
      sequence: 0,
      sourceSha256: 'b'.repeat(64),
      sha256: 'c'.repeat(64),
      storageKey: `uploads/legacy/${legacyRecordId}/${'c'.repeat(64)}.webp`,
      width: 100,
      height: 100,
      bytes: 100,
      format: 'webp',
    }],
  };
}

const manifest = {
  schemaVersion: 2,
  batchId: 'pilot-test',
  source: {
    site: 'persianpages.com',
    dumpSha256: 'd'.repeat(64),
    sitemapSha256: 'e'.repeat(64),
  },
  selection: { status: 'approved', excludedCountryCodes: ['IR'] },
  counts: {} as LegacyManifest['counts'],
  sitemapLegacyIds: [101, 102],
  listings: [listing(101), listing(102)],
} satisfies LegacyManifest;

function validPacket(): LegacyReviewPacket {
  return {
    schemaVersion: 1,
    batchId: manifest.batchId,
    manifestSha256,
    reviewedAt: now.toISOString(),
    records: [
      {
        legacyRecordId: 101,
        disposition: 'READY_FOR_QA',
        reason: 'Two current independent sources agree on this corrected business identity.',
        evidence: [
          {
            url: 'https://business.example/',
            checkedAt: now.toISOString(),
            sourceType: 'official',
            supports: ['identity', 'status', 'address', 'phone', 'website', 'services'],
          },
          {
            url: 'https://directory.example/business',
            checkedAt: now.toISOString(),
            sourceType: 'directory',
            supports: ['identity', 'language'],
          },
        ],
        proposed: {
          title: 'کسب‌وکار نمونه',
          titleEn: 'Example Business',
          description: 'این متن آزمایشی توضیحی روشن و دقیق درباره خدمات کسب‌وکار نمونه برای کاربران فارسی‌زبان ارائه می‌کند. اطلاعات این صفحه شامل نوع خدمات، محل فعالیت، شیوه تماس و زبان‌های قابل ارائه است تا کاربر پیش از برقراری ارتباط دید روشن‌تری داشته باشد. جزئیات از منابع عمومی تازه بررسی شده‌اند و متن از ادعاهای تبلیغاتی یا اطلاعات تأییدنشده پرهیز می‌کند. هدف این توضیح، معرفی منحصربه‌فرد و کاربردی کسب‌وکار برای جست‌وجوی محلی است.',
          phone: '+14165550100',
          website: 'https://business.example/',
          address: '100 Example Street, Toronto, ON A1A 1A1',
          cityNameEn: 'Toronto',
          cityNameFa: 'تورنتو',
          countryCode: 'CA',
          categorySlug: 'financial',
          approvedImageSha256: ['c'.repeat(64)],
          contentVerifiedAt: now.toISOString(),
        },
      },
      {
        legacyRecordId: 102,
        disposition: 'HOLD',
        reason: 'The current public evidence is insufficient to confirm the business status safely.',
        evidence: [{
          url: 'https://archive.example/business',
          checkedAt: now.toISOString(),
          sourceType: 'archive',
          supports: ['identity'],
        }],
      },
    ],
  };
}

test('review packet validates current evidence while remaining read-only', () => {
  const packet = validPacket();
  packet.records[1].reason = `  ${packet.records[1].reason}  `;
  const result = validateReviewPacket(packet, manifest, manifestSha256, {
    expectedRecordCount: 2,
    now,
  });
  assert.deepEqual(result.summary.dispositions, {
    READY_FOR_QA: 1,
    HOLD: 1,
    DUPLICATE: 0,
    RETIRE: 0,
  });
  assert.equal(result.summary.databaseWritesEnabled, false);
  assert.equal(result.summary.productionStateChanged, false);
  assert.equal(result.packet.records[1].reason, packet.records[1].reason.trim());
});

test('review packet rejects weak ready decisions and unreviewed images', () => {
  const weak = validPacket();
  weak.records[0].evidence = weak.records[0].evidence.slice(0, 1);
  assert.throws(() => validateReviewPacket(weak, manifest, manifestSha256, {
    expectedRecordCount: 2,
    now,
  }), /two independent sources/);

  const unknownImage = validPacket();
  unknownImage.records[0].proposed!.approvedImageSha256 = ['f'.repeat(64)];
  assert.throws(() => validateReviewPacket(unknownImage, manifest, manifestSha256, {
    expectedRecordCount: 2,
    now,
  }), /not a source image/);

  const missingPhone = validPacket();
  missingPhone.records[0].proposed!.phone = null;
  assert.throws(() => validateReviewPacket(missingPhone, manifest, manifestSha256, {
    expectedRecordCount: 2,
    now,
  }), /phone must be a non-empty string/);

  const thinDescription = validPacket();
  thinDescription.records[0].proposed!.description = 'این توضیح فارسی معتبر است، اما برای یک صفحه مستقل و مفید اطلاعات کافی ندارد.';
  assert.throws(() => validateReviewPacket(thinDescription, manifest, manifestSha256, {
    expectedRecordCount: 2,
    now,
  }), /at least 300 characters/);
});

test('review packet rejects stale reviews even when their evidence was once current', () => {
  const stale = validPacket();
  stale.reviewedAt = '2026-06-01T00:00:00.000Z';
  assert.throws(() => validateReviewPacket(stale, manifest, manifestSha256, {
    expectedRecordCount: 2,
    now,
  }), /reviewedAt is outside the allowed review window/);
});

test('review packet rejects unsafe country changes and invalid duplicate decisions', () => {
  const iran = validPacket();
  iran.records[0].proposed!.countryCode = 'IR';
  assert.throws(() => validateReviewPacket(iran, manifest, manifestSha256, {
    expectedRecordCount: 2,
    now,
  }), /non-Iran source country/);

  const duplicate = validPacket();
  duplicate.records[1] = {
    legacyRecordId: 102,
    disposition: 'DUPLICATE',
    reason: 'The source records have the same identity and should resolve to one reviewed target.',
    duplicateOfLegacyRecordId: 999,
    evidence: [{
      url: 'https://directory.example/duplicate',
      checkedAt: now.toISOString(),
      sourceType: 'directory',
      supports: ['duplicate'],
    }],
  };
  assert.throws(() => validateReviewPacket(duplicate, manifest, manifestSha256, {
    expectedRecordCount: 2,
    now,
  }), /same review packet/);
});

test('review packet rejects duplicate chains', () => {
  const duplicateChain = validPacket();
  duplicateChain.records = duplicateChain.records.map((record, index) => ({
    legacyRecordId: record.legacyRecordId,
    disposition: 'DUPLICATE',
    reason: 'The source records overlap, but duplicate chains are not valid canonical mappings.',
    duplicateOfLegacyRecordId: duplicateChain.records[index === 0 ? 1 : 0].legacyRecordId,
    evidence: [{
      url: `https://directory.example/duplicate-${record.legacyRecordId}`,
      checkedAt: now.toISOString(),
      sourceType: 'directory',
      supports: ['duplicate'],
    }],
  }));

  assert.throws(() => validateReviewPacket(duplicateChain, manifest, manifestSha256, {
    expectedRecordCount: 2,
    now,
  }), /direct, non-retired canonical record/);
});
