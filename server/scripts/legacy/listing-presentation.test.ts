import assert from 'node:assert/strict';
import test from 'node:test';
import { isClaimableListing, isClaimableListingSource } from '../../src/utils/listingClaim.js';
import { localBusinessJsonLd, renderListingBody } from '../../src/routes/meta.js';

const baseListing = {
  id: 'legacy-listing-id',
  slug: 'legacy-example',
  title: 'نمونه تاریخی',
  titleEn: 'Historical Example',
  description: 'توضیحات نمونه برای کسب‌وکار تاریخی',
  address: '123 Example Street',
  city: 'تورنتو',
  country: 'کانادا',
  phone: '+14165550100',
  website: 'https://example.com',
  latitude: null,
  longitude: null,
  photos: [] as string[],
  socialLinks: {},
  businessHours: null,
  isClaimed: false,
  phoneVerified: false,
  source: 'legacy',
  verificationStatus: 'UNVERIFIED' as const,
  lastVerifiedAt: null,
  contentUpdatedAt: new Date('2017-05-01T00:00:00Z'),
  updatedAt: new Date('2026-12-19T00:00:00Z'),
  legacyCategoryLabel: 'خدمات تخصصی تاریخی',
  category: { nameFa: 'خدمات', slug: 'services' },
};

test('legacy and scraped records are the only claimable imported sources', () => {
  assert.equal(isClaimableListingSource('legacy'), true);
  assert.equal(isClaimableListingSource('scraped'), true);
  assert.equal(isClaimableListingSource('user'), false);
  assert.equal(isClaimableListingSource('unknown'), false);
  assert.equal(isClaimableListing({ source: 'legacy', verificationStatus: 'UNVERIFIED' }), true);
  assert.equal(isClaimableListing({ source: 'legacy', verificationStatus: 'RETIRED' }), false);
});

test('bot HTML discloses historical status, identity, verification, and correction path', () => {
  const html = renderListingBody({
    listing: baseListing,
    breadcrumbs: [],
    exploreLinks: [],
  });

  assert.match(html, /اطلاعات تاریخی و هنوز تأییدنشده/);
  assert.match(html, /lang="en" dir="ltr">Historical Example/);
  assert.match(html, /زمینه تخصصی: <strong>خدمات تخصصی تاریخی<\/strong>/);
  assert.match(html, /آخرین به‌روزرسانی محتوا: 2017-05-01/);
  assert.match(html, /آخرین تأیید: هنوز تأیید نشده/);
  assert.match(html, /mailto:support@persianpages\.com/);
  assert.match(html, /مالک این کسب‌وکار هستید؟/);
  assert.doesNotMatch(html, /href="[^"]+">خدمات تخصصی تاریخی<\/a>/);
});

test('verified legacy HTML shows the verification date and removes the warning', () => {
  const html = renderListingBody({
    listing: {
      ...baseListing,
      verificationStatus: 'VERIFIED',
      lastVerifiedAt: new Date('2026-11-20T00:00:00Z'),
    },
    breadcrumbs: [],
    exploreLinks: [],
  });

  assert.doesNotMatch(html, /اطلاعات تاریخی و هنوز تأییدنشده/);
  assert.match(html, /آخرین تأیید: 2026-11-20/);
});

test('retired legacy HTML remains historical even when old trust flags are present', () => {
  const html = renderListingBody({
    listing: {
      ...baseListing,
      isClaimed: false,
      phoneVerified: true,
      verificationStatus: 'RETIRED',
      lastVerifiedAt: new Date('2025-04-12T00:00:00Z'),
    },
    breadcrumbs: [],
    exploreLinks: [],
  });

  assert.match(html, /اطلاعات تاریخی و هنوز تأییدنشده/);
  assert.match(html, /آخرین تأیید: 2025-04-12/);
  assert.doesNotMatch(html, /مالک این کسب‌وکار هستید؟/);
});

test('crawler structured data preserves the English business identity', () => {
  const jsonLd = localBusinessJsonLd(baseListing);

  assert.equal(jsonLd.name, 'نمونه تاریخی');
  assert.equal(jsonLd.alternateName, 'Historical Example');
  assert.deepEqual(jsonLd.keywords, ['خدمات تخصصی تاریخی']);
  assert.equal('additionalType' in jsonLd, false);
  assert.equal('image' in jsonLd, false);
  assert.equal(jsonLd.address.addressCountry, 'CA');
});
