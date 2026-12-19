const CLAIMABLE_LISTING_SOURCES = new Set(['scraped', 'legacy']);

export function isClaimableListingSource(source: string): boolean {
  return CLAIMABLE_LISTING_SOURCES.has(source);
}

export function isClaimableListing(listing: {
  source: string;
  verificationStatus?: string;
}): boolean {
  return isClaimableListingSource(listing.source)
    && listing.verificationStatus !== 'RETIRED';
}
