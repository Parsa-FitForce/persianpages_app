import { MIN_INDEXABLE_BROWSE_LISTINGS, selectCanonicalListings, type SeoListing } from './seo.js';
import { getListingEditorial } from './listingEditorial.js';

export type NearbyBrowseSection = {
  heading: string;
  intro: string;
  listings: { title: string; city: string; href: string; specialty?: string }[];
};

const MAX_NEARBY_LISTINGS = 6;

// Curated nearby localities for two existing city guides. These links are
// supplemental: they must not change city filters, totals, or indexability.
const NEARBY_CITIES_BY_GUIDE = new Map([
  ['کانادا|تورنتو', new Set(['تورن‌هیل', 'ریچموند‌هیل'].map(cityKey))],
  ['آمریکا|لس‌آنجلس', new Set(['بربنک', 'گلندیل', 'تاوزند اوکس'].map(cityKey))],
]);

function cityKey(city: string): string {
  return city.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c\u200d-]+/g, '').toLowerCase();
}

export function getNearbyBrowseSection({
  country,
  city,
  categorySlug,
  cityListingCount,
  countryListings,
}: {
  country: string;
  city: string;
  categorySlug?: string;
  cityListingCount: number;
  countryListings: SeoListing[];
}): NearbyBrowseSection | null {
  if (categorySlug || cityListingCount < MIN_INDEXABLE_BROWSE_LISTINGS) return null;
  const nearbyCities = NEARBY_CITIES_BY_GUIDE.get(`${country}|${city}`);
  if (!nearbyCities) return null;

  const listings = selectCanonicalListings(countryListings.filter((listing) => listing.country === country))
    .filter((listing) => nearbyCities.has(cityKey(listing.city)))
    .slice(0, MAX_NEARBY_LISTINGS)
    .flatMap((listing) => {
      if (!listing.slug) return [];
      const editorial = getListingEditorial(listing, true);
      return [{
        title: listing.title,
        city: listing.city,
        href: `/listing/${encodeURIComponent(listing.slug)}`,
        ...(editorial && { specialty: editorial.specialty }),
      }];
    });

  return listings.length ? {
    heading: 'کسب‌وکارهای بررسی‌شده در شهرهای اطراف',
    intro: 'این کسب‌وکارها در شهرهای اطراف‌اند و در تعداد نتایج این شهر حساب نشده‌اند.',
    listings,
  } : null;
}
