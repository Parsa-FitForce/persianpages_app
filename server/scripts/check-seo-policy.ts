import {
  EXTERNAL_VERIFICATION_MAX_AGE_MS,
  getListingSeoDecision,
  isSeoEligibleBrowseSource,
  isSeoEligibleListing,
  MIN_INDEXABLE_BROWSE_LISTINGS,
  selectCanonicalListings,
} from '../src/utils/seo.js';
import {
  buildBrowsePageContent,
  EDITORIAL_BROWSE_PAGE_KEYS,
  EDITORIAL_HUB_PAGE_KEYS,
} from '../src/utils/browseContent.js';

type TestListing = Parameters<typeof isSeoEligibleListing>[0];

function listing(overrides: Partial<TestListing> = {}): TestListing {
  return {
    id: 'base',
    slug: 'base-listing',
    title: 'کسب‌وکار نمونه',
    description: 'این یک توضیح کامل و اختصاصی برای یک کسب‌وکار ایرانی است که اطلاعات کافی درباره خدمات، موقعیت، راه‌های ارتباطی، تجربه مشتریان، دسته‌بندی، ویژگی‌های مهم و جزئیات قابل اعتماد ارائه می‌کند. این متن عمداً بلندتر از حداقل لازم نوشته شده تا صفحه به‌عنوان یک صفحه مستقل و مفید برای کاربران و موتورهای جستجو قابل ارزیابی باشد.',
    address: '123 Main St',
    city: 'لس‌آنجلس',
    country: 'آمریکا',
    phone: '+13105550100',
    website: 'https://example.com',
    placeId: 'place-base',
    photos: ['https://example.com/photo.jpg'],
    businessHours: { monday: '09:00 - 17:00' },
    isActive: true,
    isClaimed: false,
    phoneVerified: false,
    verificationStatus: 'UNVERIFIED',
    lastVerifiedAt: null,
    source: 'scraped',
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

function assert(condition: unknown, message: string) {
  if (!condition) {
    throw new Error(message);
  }
}

assert(MIN_INDEXABLE_BROWSE_LISTINGS >= 25, 'Browse pages must concentrate indexing on substantial hubs.');
assert(
  !isSeoEligibleBrowseSource(listing({ source: 'legacy' })),
  'Unverified recovered legacy records must not dilute indexable browse hubs.'
);
assert(
  isSeoEligibleBrowseSource(listing({
    source: 'legacy',
    verificationStatus: 'VERIFIED',
    lastVerifiedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
  })),
  'Currently verified recovered legacy records should support browse hubs.'
);
assert(
  isSeoEligibleBrowseSource(listing()),
  'Complete modern browse records should retain the existing hub policy.'
);
assert(!isSeoEligibleListing(listing()), 'Unclaimed imported listings must not create standalone indexable pages.');
assert(isSeoEligibleListing(listing({ isClaimed: true })), 'Claimed rich listings should be indexable.');
assert(isSeoEligibleListing(listing({ phoneVerified: true })), 'Phone-verified rich listings should be indexable.');
assert(
  isSeoEligibleListing(listing({
    verificationStatus: 'VERIFIED',
    lastVerifiedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
  })),
  'Recently externally verified rich listings should be indexable.'
);
assert(
  isSeoEligibleListing(listing({
    photos: [],
    businessHours: null,
    verificationStatus: 'VERIFIED',
    lastVerifiedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
  })),
  'A current external verification must itself satisfy the rich-signal requirement.'
);
assert(
  !isSeoEligibleListing(listing({
    verificationStatus: 'VERIFIED',
    lastVerifiedAt: new Date(Date.now() - EXTERNAL_VERIFICATION_MAX_AGE_MS - 1000),
  })),
  'Expired external verification must not remain indexable.'
);
assert(
  !isSeoEligibleListing(listing({
    verificationStatus: 'VERIFIED',
    lastVerifiedAt: new Date(Date.now() + 60 * 1000),
  })),
  'Future-dated verification must fail closed.'
);
assert(
  !isSeoEligibleListing(listing({ verificationStatus: 'STALE' })),
  'Stale listings must not be indexable.'
);
assert(
  !isSeoEligibleListing(listing({ verificationStatus: 'RETIRED', isClaimed: true, phoneVerified: true })),
  'Retired listings must fail closed even when older trust flags remain set.'
);
assert(
  !isSeoEligibleListing(listing({ verificationStatus: 'UNVERIFIED' })),
  'Unverified imported listings must not be indexable.'
);
assert(!isSeoEligibleListing(listing({ description: 'too short' })), 'Thin listing descriptions must not be indexable.');
assert(!isSeoEligibleListing(listing({ website: null })), 'Listings without a website must not be indexable.');
assert(!isSeoEligibleListing(listing({ phone: null })), 'Listings without a phone must not be indexable.');
assert(!isSeoEligibleListing(listing({ photos: [], businessHours: null, isClaimed: false, phoneVerified: false })), 'Listings without any rich signal must not be indexable.');
assert(!isSeoEligibleListing(listing({ isActive: false })), 'Inactive listings must not be indexable.');

const weakerDuplicate = listing({
  id: 'weaker',
  slug: 'weaker-duplicate',
  photos: ['https://example.com/one.jpg'],
  isClaimed: true,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
});
const strongerDuplicate = listing({
  id: 'stronger',
  slug: 'stronger-duplicate',
  photos: [
    'https://example.com/one.jpg',
    'https://example.com/two.jpg',
    'https://example.com/three.jpg',
  ],
  isClaimed: true,
  updatedAt: new Date('2026-01-02T00:00:00Z'),
});
const canonical = selectCanonicalListings([weakerDuplicate, strongerDuplicate]);

assert(canonical.length === 1, 'Duplicate listings should collapse to one canonical listing.');
assert(canonical[0]?.id === 'stronger', 'The richer duplicate should win canonical selection.');
const weakerSeoDecision = getListingSeoDecision(weakerDuplicate, [weakerDuplicate, strongerDuplicate]);
assert(!weakerSeoDecision.seoIndexable, 'A weaker duplicate must not be independently indexable.');
assert(
  weakerSeoDecision.canonicalPath === '/listing/stronger-duplicate',
  'API and crawler metadata must share the stronger duplicate canonical path.'
);

const olderContentImportedLater = listing({
  id: 'older-content',
  slug: 'older-content',
  isClaimed: true,
  contentUpdatedAt: new Date('2017-01-01T00:00:00Z'),
  updatedAt: new Date('2026-12-17T00:00:00Z'),
});
const newerContentImportedEarlier = listing({
  id: 'newer-content',
  slug: 'newer-content',
  isClaimed: true,
  contentUpdatedAt: new Date('2025-01-01T00:00:00Z'),
  updatedAt: new Date('2026-12-16T00:00:00Z'),
});
const contentDateCanonical = selectCanonicalListings([
  olderContentImportedLater,
  newerContentImportedEarlier,
]);

assert(
  contentDateCanonical[0]?.id === 'newer-content',
  'Import time must not make historically older content win canonical selection.'
);

const restaurantBrowseContent = buildBrowsePageContent({
  countryName: 'آمریکا',
  cityName: 'لس‌آنجلس',
  categorySlug: 'restaurant',
  categoryName: 'رستوران',
  totalCount: 24,
});
const medicalBrowseContent = buildBrowsePageContent({
  countryName: 'کانادا',
  cityName: 'تورنتو',
  categorySlug: 'medical',
  categoryName: 'پزشکی',
  totalCount: 18,
});

assert(restaurantBrowseContent.intro.includes('۲۴'), 'Browse content should include the real localized result count.');
assert(restaurantBrowseContent.overviewHeading.includes('لس‌آنجلس'), 'Browse content should identify the selected city.');
assert(restaurantBrowseContent.checklist.length >= 3, 'Browse content should include actionable selection guidance.');
assert(
  restaurantBrowseContent.paragraphs.join(' ') !== medicalBrowseContent.paragraphs.join(' '),
  'Different browse categories should receive category-specific content.'
);
assert(
  !Object.values(restaurantBrowseContent).flat().join(' ').includes('undefined'),
  'Browse content must never expose missing template values.'
);
assert(EDITORIAL_BROWSE_PAGE_KEYS.length === 28, 'Priority city/category pages should retain their editorial intros.');
assert(EDITORIAL_HUB_PAGE_KEYS.length === 27, 'Every concentrated indexable hub should have a hand-written editorial intro.');
const hubIntros = [
  buildBrowsePageContent({ countryName: 'آمریکا', totalCount: 440 }).intro,
  buildBrowsePageContent({ countryName: 'آمریکا', categorySlug: 'restaurant', categoryName: 'رستوران', totalCount: 176 }).intro,
  buildBrowsePageContent({ countryName: 'آمریکا', cityName: 'لس‌آنجلس', totalCount: 41 }).intro,
];
assert(hubIntros.every((intro) => !intro.startsWith('در این صفحه')), 'Indexable hub pages must not use the generic introduction.');
assert(new Set(hubIntros).size === hubIntros.length, 'Country, category, and city hub intros must be distinct.');
const categoryNames: Record<string, string> = {
  medical: 'پزشکی',
  legal: 'حقوقی',
  restaurant: 'رستوران',
  grocery: 'سوپرمارکت',
  financial: 'مالی',
};
const editorialIntros = EDITORIAL_BROWSE_PAGE_KEYS.map((key) => {
  const [countryName, cityName, categorySlug] = key.split('|');
  const content = buildBrowsePageContent({
    countryName,
    cityName,
    categorySlug,
    categoryName: categoryNames[categorySlug] || categorySlug,
    totalCount: 10,
  });
  assert(content.intro.includes('۱۰'), `Editorial intro ${key} should retain the live localized count.`);
  assert(content.intro.length >= 180, `Editorial intro ${key} should contain substantive local guidance.`);
  assert(!content.intro.startsWith('در این صفحه'), `Editorial intro ${key} should not use the generic fallback.`);
  return content.intro;
});
assert(
  new Set(editorialIntros).size === EDITORIAL_BROWSE_PAGE_KEYS.length,
  'Editorial city/category intros should be unique.'
);
assert(
  medicalBrowseContent.intro.includes('انتاریو'),
  'Priority city/category pages should use hand-written local editorial copy.'
);
assert(
  MIN_INDEXABLE_BROWSE_LISTINGS === 25,
  'Homepage guide links and browse sitemaps must share the same eligibility threshold.'
);
const genericBrowseContent = buildBrowsePageContent({
  countryName: 'ژاپن',
  cityName: 'اوساکا',
  categorySlug: 'financial',
  categoryName: 'مالی',
  totalCount: 3,
});
assert(
  genericBrowseContent.intro.startsWith('در این صفحه'),
  'Non-priority pages should retain the safe generated fallback.'
);

console.log('SEO policy check passed.');
