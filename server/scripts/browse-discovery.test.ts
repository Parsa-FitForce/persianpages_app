import assert from 'node:assert/strict';
import test from 'node:test';
import { getNearbyBrowseSection } from '../src/utils/browseDiscovery.js';
import { MIN_INDEXABLE_BROWSE_LISTINGS, type SeoListing } from '../src/utils/seo.js';

function listing(slug: string, city: string, overrides: Partial<SeoListing> = {}): SeoListing {
  return {
    id: slug,
    slug,
    title: slug,
    description: 'Current services, service area, and contact information. '.repeat(8),
    address: `100 Example Street, suite ${slug}`,
    city,
    country: 'کانادا',
    phone: '+14165550100',
    website: 'https://business.example',
    placeId: null,
    photos: [],
    isActive: true,
    isClaimed: false,
    phoneVerified: false,
    verificationStatus: 'VERIFIED',
    lastVerifiedAt: new Date(),
    source: 'legacy',
    updatedAt: new Date(),
    ...overrides,
  };
}

const toronto = {
  country: 'کانادا',
  city: 'تورنتو',
  cityListingCount: MIN_INDEXABLE_BROWSE_LISTINGS,
};

test('city-guide discovery links stay local and expose only current canonical listings', () => {
  const verified = listing('nearby-studio', 'تورن هیل', { placeId: 'studio' });
  const duplicate = listing('duplicate', 'تورن‌هیل', {
    placeId: 'studio',
    lastVerifiedAt: new Date(Date.now() - 86_400_000),
    updatedAt: new Date(Date.now() - 86_400_000),
  });
  const result = getNearbyBrowseSection({ ...toronto, countryListings: [
    duplicate,
    verified,
    listing('city-proper', 'تورنتو'),
    listing('unreviewed-preview', 'ریچموند‌هیل', { verificationStatus: 'UNVERIFIED' }),
    listing('expired', 'ریچموند‌هیل', { lastVerifiedAt: new Date('2023-01-01') }),
    listing('retired', 'ریچموند‌هیل', { verificationStatus: 'RETIRED' }),
    listing('inactive', 'ریچموند‌هیل', { isActive: false }),
    listing('wrong-country', 'ریچموند‌هیل', { country: 'آمریکا' }),
    listing('other-city', 'ونکوور'),
  ] });
  assert.deepEqual(result?.listings, [
    { title: 'nearby-studio', city: 'تورن هیل', href: '/listing/nearby-studio' },
  ]);
});

test('nearby discovery is bounded and never extends filtered or thin guides', () => {
  const countryListings = Array.from({ length: 8 }, (_, i) => listing(`nearby-${i}`, 'گلندیل', { country: 'آمریکا' }));
  const losAngeles = { ...toronto, country: 'آمریکا', city: 'لس‌آنجلس', countryListings };
  assert.equal(getNearbyBrowseSection(losAngeles)?.listings.length, 6);
  assert.equal(getNearbyBrowseSection({ ...losAngeles, categorySlug: 'services' }), null);
  assert.equal(getNearbyBrowseSection({ ...losAngeles, cityListingCount: MIN_INDEXABLE_BROWSE_LISTINGS - 1 }), null);
  assert.equal(getNearbyBrowseSection({ ...losAngeles, city: 'گلندیل' }), null);
  assert.equal(getNearbyBrowseSection({ ...losAngeles, city: '' }), null);
});
