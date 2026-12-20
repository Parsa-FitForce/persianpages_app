export type VerificationStatusValue = 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'STALE' | 'RETIRED';

export type SeoListing = {
  id: string;
  slug: string | null;
  title: string;
  description: string;
  address: string;
  city: string;
  country: string;
  phone: string | null;
  website: string | null;
  placeId: string | null;
  photos: string[];
  businessHours?: unknown;
  isActive: boolean;
  isClaimed: boolean;
  phoneVerified: boolean;
  verificationStatus?: VerificationStatusValue;
  lastVerifiedAt?: Date | null;
  contentUpdatedAt?: Date | null;
  source: string;
  updatedAt: Date;
};

export const MIN_INDEXABLE_LISTING_DESCRIPTION_LENGTH = 300;
export const EXTERNAL_VERIFICATION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
// Search Console showed Google rejecting nearly the entire programmatic catalog.
// Concentrate crawl demand on substantial hubs until the domain earns authority.
export const MIN_INDEXABLE_BROWSE_LISTINGS = 25;

function normalize(value: string | null | undefined): string {
  return (value || '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function isSeoEligibleBrowseSource(listing: SeoListing): boolean {
  // Recovered legacy records are intentionally published as noindex previews
  // before review. Do not let those historical, potentially stale records
  // dilute an otherwise indexable browse hub until they have a current trust
  // signal. Modern scraped records retain the existing completeness policy.
  if (listing.source === 'legacy' && !hasCurrentTrustSignal(listing)) {
    return false;
  }

  const hasBusinessHours = Boolean(
    listing.businessHours
      && typeof listing.businessHours === 'object'
      && Object.keys(listing.businessHours).length > 0
  );
  const hasRichSignal = listing.photos.length > 0
    || hasBusinessHours
    || listing.isClaimed
    || listing.phoneVerified
    || hasCurrentTrustSignal(listing);

  return Boolean(
    listing.isActive
      && listing.verificationStatus !== 'RETIRED'
      && listing.slug
      && normalize(listing.title).length >= 3
      && listing.description.trim().length >= MIN_INDEXABLE_LISTING_DESCRIPTION_LENGTH
      && normalize(listing.address)
      && normalize(listing.city)
      && normalize(listing.country)
      && listing.phone
      && listing.website
      && hasRichSignal
  );
}

type TrustSignalListing = Pick<
  SeoListing,
  'isClaimed' | 'phoneVerified' | 'verificationStatus' | 'lastVerifiedAt'
>;

export function hasCurrentTrustSignal(
  listing: TrustSignalListing,
  now: Date = new Date()
): boolean {
  if (listing.verificationStatus === 'RETIRED') return false;
  if (listing.isClaimed || listing.phoneVerified) return true;
  if (listing.verificationStatus !== 'VERIFIED' || !listing.lastVerifiedAt) return false;

  const verifiedAt = listing.lastVerifiedAt.getTime();
  const age = now.getTime() - verifiedAt;
  return age >= 0 && age <= EXTERNAL_VERIFICATION_MAX_AGE_MS;
}

export function isSeoEligibleListing(listing: SeoListing): boolean {
  // Imported records remain useful inside browse hubs, but a standalone page
  // is indexable only after a first-party trust event. This avoids asking
  // search engines to index hundreds of AI-enriched third-party records.
  return Boolean(
    isSeoEligibleBrowseSource(listing)
      && hasCurrentTrustSignal(listing)
  );
}

export function listingDuplicateKey(listing: SeoListing): string {
  if (listing.placeId) return `place:${listing.placeId}`;
  return `address:${normalize(listing.address)}|${normalize(listing.city)}|${normalize(listing.country)}`;
}

function listingQualityScore(listing: SeoListing): number {
  return (
    (listing.isClaimed ? 1000 : 0)
    + (listing.phoneVerified ? 500 : 0)
    + (
      !listing.isClaimed
      && !listing.phoneVerified
      && hasCurrentTrustSignal(listing)
        ? 250
        : 0
    )
    + Math.min(listing.photos.length, 5) * 20
    + (listing.website ? 25 : 0)
    + (listing.phone ? 15 : 0)
    + Math.min(listing.description.trim().length, 500) / 10
  );
}

function listingContentDate(listing: SeoListing): Date {
  return listing.contentUpdatedAt || listing.updatedAt;
}

export function selectCanonicalListings<T extends SeoListing>(
  listings: T[],
  isEligible: (listing: T) => boolean = isSeoEligibleListing
): T[] {
  const canonicalByKey = new Map<string, T>();

  for (const listing of listings) {
    if (!isEligible(listing)) continue;

    const key = listingDuplicateKey(listing);
    const existing = canonicalByKey.get(key);
    if (!existing) {
      canonicalByKey.set(key, listing);
      continue;
    }

    const scoreDifference = listingQualityScore(listing) - listingQualityScore(existing);
    if (
      scoreDifference > 0
      || (scoreDifference === 0 && listingContentDate(listing) > listingContentDate(existing))
      || (
        scoreDifference === 0
        && listingContentDate(listing).getTime() === listingContentDate(existing).getTime()
        && listing.id < existing.id
      )
    ) {
      canonicalByKey.set(key, listing);
    }
  }

  return [...canonicalByKey.values()];
}

export function findCanonicalListing<T extends SeoListing>(
  listing: T,
  candidates: T[]
): T | null {
  if (!isSeoEligibleListing(listing)) return null;
  const duplicateKey = listingDuplicateKey(listing);
  return selectCanonicalListings(candidates).find(
    (candidate) => listingDuplicateKey(candidate) === duplicateKey
  ) || null;
}

export function getListingSeoDecision<T extends SeoListing>(
  listing: T,
  candidates: T[]
): {
  seoIndexable: boolean;
  canonicalListing: T | null;
  canonicalPath: string;
} {
  const canonicalListing = findCanonicalListing(listing, candidates);
  const canonicalTarget = canonicalListing || listing;

  return {
    seoIndexable: canonicalListing?.id === listing.id,
    canonicalListing,
    canonicalPath: `/listing/${canonicalTarget.slug || canonicalTarget.id}`,
  };
}
