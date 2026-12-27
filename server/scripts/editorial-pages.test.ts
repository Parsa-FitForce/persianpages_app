import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBrowseBody, renderListingBody } from '../src/routes/meta.js';
import { buildBrowsePageContent, CITY_GUIDE_CONTENT_DATES } from '../src/utils/browseContent.js';
import { getNearbyBrowseSection } from '../src/utils/browseDiscovery.js';
import { getListingEditorial, latestEditorialDate } from '../src/utils/listingEditorial.js';
import { getListingSeoDecision, MIN_INDEXABLE_BROWSE_LISTINGS } from '../src/utils/seo.js';

const cases = [
  {
    slug: 'sayan-photo-toronto', title: 'عکاسی سایان', city: 'تورن‌هیل', country: 'کانادا',
    hub: '/browse/ca/toronto', hubCity: 'تورنتو', localDetail: 'استیلز',
    usefulDetail: 'واحد ۲۰۳', resource: 'sayanphotography.ca/portfolio/',
  },
  {
    slug: 'farmers-insurance-los-angeles', title: 'ادوارد مددی — بیمه فارمرز', city: 'بربنک', country: 'آمریکا',
    hub: '/browse/us/los-angeles', hubCity: 'لس‌آنجلس', localDetail: 'وست‌وود',
    usefulDetail: 'درخواست وقت به زبان فارسی', resource: 'insurance.ca.gov/license-status/',
  },
];

for (const profile of cases) {
  test(`${profile.slug} has source-backed HTML and two-way metro guide links without changing eligibility`, () => {
    const listing = {
      id: profile.slug, slug: profile.slug, title: profile.title,
      titleEn: null, description: 'Existing reviewed listing description. '.repeat(11),
      address: '100 Example Street', city: profile.city, country: profile.country,
      phone: '+14165550100', website: 'https://example.test',
      photos: [], socialLinks: null, businessHours: null, placeId: null, isActive: true,
      isClaimed: false, phoneVerified: false, source: 'legacy',
      verificationStatus: 'VERIFIED' as const, lastVerifiedAt: new Date(),
      contentUpdatedAt: new Date('2026-12-20T00:00:00Z'), updatedAt: new Date(),
      legacyCategoryLabel: 'فروشگاه - گالری', category: { nameFa: 'خدمات', slug: 'services' },
    };
    const seo = getListingSeoDecision(listing, [listing]);
    assert.equal(seo.canonicalPath, `/listing/${profile.slug}`);
    assert.equal(seo.seoIndexable, true);
    const editorial = getListingEditorial(listing, seo.seoIndexable);
    assert.ok(editorial);
    assert.equal(editorial.guide.href, profile.hub);
    assert.ok(editorial.pageTitle.includes(profile.city));
    assert.equal(getListingEditorial(listing, false), null);
    assert.equal(getListingEditorial({ ...listing, isClaimed: true }, true), null);
    assert.equal(getListingEditorial({ ...listing, city: 'شهر دیگر' }, true), null);
    assert.equal(getListingEditorial({ ...listing, source: 'scraped' }, true), null);

    const html = renderListingBody({ listing, breadcrumbs: [], exploreLinks: [], editorial });
    assert.ok(html.includes(profile.usefulDetail));
    assert.ok(html.includes(profile.resource));
    assert.ok(html.includes(`href="${profile.hub}"`));
    assert.ok(html.includes(`datetime="${editorial.checkedOn}"`));
    assert.ok(!html.includes(listing.legacyCategoryLabel));
    const stale = { ...listing, verificationStatus: 'STALE' as const };
    const oldHtml = renderListingBody({ listing: stale, breadcrumbs: [], exploreLinks: [] });
    assert.ok(oldHtml.includes('اطلاعات تاریخی و هنوز تأییدنشده'));
    assert.ok(!oldHtml.includes(profile.resource));

    const content = buildBrowsePageContent({
      cityName: profile.hubCity, countryName: profile.country, totalCount: MIN_INDEXABLE_BROWSE_LISTINGS,
    });
    const nearby = getNearbyBrowseSection({
      country: profile.country, city: profile.hubCity, cityListingCount: MIN_INDEXABLE_BROWSE_LISTINGS, countryListings: [listing],
    });
    const guideHtml = renderBrowseBody({ h1: profile.hubCity, content, listings: [], totalCount: MIN_INDEXABLE_BROWSE_LISTINGS, nearby });
    assert.ok(guideHtml.includes(profile.localDetail));
    assert.ok(guideHtml.includes(`href="/listing/${profile.slug}"`));
    assert.ok(guideHtml.includes(editorial.specialty));
    assert.ok(guideHtml.includes('پیوندهای کاربردی'));
    assert.ok(content.intro.includes('۲۵'));
  });
}

test('editorial dates only refresh existing sitemap entries and cannot replace newer content dates', () => {
  assert.deepEqual([...CITY_GUIDE_CONTENT_DATES.keys()], cases.map(({ hub }) => hub));
  const original = new Date('2026-12-20T10:00:00Z');
  const newer = new Date('2026-12-29T10:00:00Z');
  assert.equal(latestEditorialDate(original, '2026-12-27').toISOString(), '2026-12-27T00:00:00.000Z');
  assert.equal(latestEditorialDate(newer, '2026-12-27'), newer);
  assert.equal(latestEditorialDate(original), original);
  assert.equal(buildBrowsePageContent({ countryName: 'کانادا', cityName: 'ونکوور', totalCount: 30 }).references, undefined);
  assert.equal(buildBrowsePageContent({ countryName: 'کانادا', cityName: 'تورنتو', categorySlug: 'medical', totalCount: 30 }).references, undefined);
});
